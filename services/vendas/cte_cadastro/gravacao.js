const b = require('../../financeiro/baixa/banco');
const titulo = require('../../financeiro/baixa/titulo');
const colunas = require('../nota_saida_nucleo/colunas');
const { gravarTitulosReceber } = require('../nota_saida_nucleo');
const { linhaIbsCbs } = require('../pedido_impostos');
const transacoesVendedor = require('../../fiscal/tributacao/transacao_venda');
const { titulosDoCte } = require('../../fiscal/sysnf/cte_cancelado');
const { nomesMunicipios } = require('../mdfe_cadastro/consulta');
const { documentoFormatado } = require('../mdfe_cadastro/regras');
const impostos = require('./impostos');
const t = require('./tabelas');
const r = require('./regras');
const referencia = require('./referencia');
const c = require('./consulta');
const travaFiscal = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * Gravação do CT-e (btnGravarClick do desktop, u_cadastroCTE.pas): cad_cte, as filhas, o IBS/CBS, as parcelas e os
 * títulos a receber, tudo numa transação. Não transmite: a transmissão é da Consulta CT-e.
 *
 * Diferente do desktop (correções):
 *   - alterar só CT-e não transmitido ou rejeitado, conferido com o registro travado, e bloqueado se QUALQUER parcela foi
 *     recebida ou tem boleto registrado (o desktop olhava só a primeira);
 *   - títulos na mesma transação do CT-e; na alteração, os em aberto são refeitos;
 *   - número tirado com a série travada, pulando os já usados; empresa e série não mudam na alteração;
 *   - impostos calculados aqui, pelas regras do CT-e (impostos.js); a tela só mostra.
 */

const PRI = () => b.PRI();
const PUB = () => b.PUB();
const n = (v) => Number(v) || 0;
const FILHAS = [['cte_composicao_servico', 'LIG_ID_CTE'], ['cte_itens_carga', 'LIG_ID_CTE'], ['cte_documentos_anexos', 'LIG_ID_CTE'], ['cte_parcelas', 'LIG_ID_CTE'], ['cte_complementar', 'LIG_ID_CTE'], ['cte_ibscbs', 'CTE_ID']];

const existe = async (sql, repl, tr) => (await b.consultar(sql, repl, tr)).length > 0;

/** Confere no banco o que regras.js não consegue. Devolve { problemas, empresa, transacao, serie, tomador, financeiro, origem }. */
async function conferirNoBanco(d, { req, atual, filialLiberada, transaction: tr }) {
	const problemas = [];
	const [empresa] = await b.consultar(`SELECT * FROM ${PRI()}.empresas WHERE FILIAL = :filial AND SITUACAO = 'A'`, { filial: d.filial }, tr);
	if (!empresa || !(await filialLiberada(d.filial))) return { problemas: [`A empresa ${d.filial || ''} não está ativa ou não está liberada para você.`] };

	const [transacao] = await b.consultar(`SELECT tr.*, (${c.TRANSACAO_CTE}) AS SERVE FROM ${PRI()}.transacoes tr WHERE tr.FILIAL = :filial AND tr.CODIGO = :codigo`, { filial: d.filial, codigo: d.transacao }, tr);
	const mesma = atual && n(atual.LIG_ID_TRANSACAO) === d.transacao;
	if (d.transacao && (!transacao || (!mesma && (!n(transacao.SERVE) || transacao.ATIVA === 'N')))) problemas.push('A transação escolhida não emite CT-e nesta empresa ou está inativa (marque "Gera CT-e" no cadastro da transação).');
	else if (transacao && !mesma) {
		const liberadas = await transacoesVendedor.liberadasAoVendedor(req, d.filial, { transaction: tr });
		if (liberadas && !liberadas.includes(d.transacao)) problemas.push('A transação escolhida não está liberada para você.');
	}
	const [serie] = await b.consultar(`SELECT CODIGO, NOME, MOD_SINTEGRA, ORIGEM FROM ${PRI()}.series WHERE CODIGO = :serie`, { serie: d.serie }, tr);
	const daTransacao = transacao ? [1, 2, 3, 4, 5].map((i) => n(transacao[`SERIE${i}`])) : [];
	if (d.serie && !serie) problemas.push('Série não encontrada.');
	else if (serie && !atual && (String(serie.MOD_SINTEGRA) !== '57' || serie.ORIGEM === 'T' || !daTransacao.includes(d.serie))) problemas.push('A série escolhida não é de CT-e próprio (modelo 57) ou não é da transação.');

	const municipios = await nomesMunicipios([d.envio.municipio, d.inicio.municipio, d.fim.municipio], tr);
	for (const [campo, nome] of [['envio', 'de envio'], ['inicio', 'de início da prestação'], ['fim', 'de término da prestação']]) {
		const m = municipios.get(d[campo].municipio);
		if (d[campo].municipio && !m) problemas.push(`A cidade ${nome} não foi encontrada.`);
		else if (m && t.UFS.includes(d[campo].uf) && m.uf !== d[campo].uf) problemas.push(`A cidade ${nome} (${m.nome}) não é da UF ${d[campo].uf}.`);
	}

	if (d.cfop.length === 4 && transacao) {
		const aceitos = (await c.cfops({ filial: d.filial, transacao: d.transacao, ufInicio: d.inicio.uf, ufFim: d.fim.uf }, tr)).map((x) => r.digitos(x.codigo));
		const gravado = atual && r.digitos(atual.CFOP) === d.cfop && mesma;
		if (!aceitos.includes(d.cfop) && !gravado) problemas.push(`O CFOP ${d.cfop[0]}.${d.cfop.slice(1)} não está nas regras de CFOP da transação para esta prestação.`);
	}

	const partes = {};
	for (const [campo, tipo, nome] of [['remetente', 'cliente', 'remetente'], ['destinatario', 'cliente', 'destinatário'], ['expedidor', 'fornecedor', 'expedidor'], ['recebedor', 'fornecedor', 'recebedor']]) {
		if (!d[campo]) continue;
		try {
			const p = await c.parte(tipo, d[campo], tr);
			partes[campo] = p;
			if (p.pendencias.length) problemas.push(`Corrija o cadastro do ${nome} ${p.nome}: ${p.pendencias.join(' e ')}.`);
		} catch (e) {
			if (!(e instanceof c.ErroCadastroCte)) throw e;
			problemas.push(`O ${nome} não foi encontrado.`);
		}
	}
	let tomador = 0;
	if (t.TOMADORES[d.tomador.papel]) {
		try {
			tomador = await c.resolverTomador(d, tr);
			if (tomador) {
				const p = await c.parte('cliente', tomador, tr);
				partes.tomador = p;
				if (d.tomador.papel === '4' && p.pendencias.length) problemas.push(`Corrija o cadastro do tomador ${p.nome}: ${p.pendencias.join(' e ')}.`);
			}
		} catch (e) {
			if (!(e instanceof c.ErroCadastroCte)) throw e;
			// Expedidor/recebedor que não existe já foi apontado acima
			if (e.status !== 404 || d.tomador.papel === '4') problemas.push(e.message);
		}
	}

	if (d.vendedor && !(await existe(`SELECT 1 x FROM ${PUB()}.cad_vend WHERE CODIGO = :v`, { v: d.vendedor }, tr))) problemas.push('O vendedor não foi encontrado.');
	if (d.motorista && !(await existe(`SELECT 1 x FROM ${PUB()}.cad_vend WHERE CODIGO = :v`, { v: d.motorista }, tr))) problemas.push('O motorista não foi encontrado.');
	if (d.veiculo && !(await existe(`SELECT 1 x FROM ${PUB()}.cad_veic WHERE CODIGO = :v`, { v: d.veiculo }, tr))) problemas.push('O veículo não foi encontrado.');
	const servicos = [...new Set(d.servicos.map((x) => x.servico).filter(Boolean))];
	if (servicos.length) {
		const achados = new Map((await b.consultar(`SELECT CODIGO c, TRIM(APLICACAO) d FROM ${PUB()}.cad_serv WHERE CODIGO IN (:servicos)`, { servicos }, tr)).map((x) => [n(x.c), x.d]));
		for (const s of d.servicos.filter((x) => x.servico)) {
			if (!achados.has(s.servico)) problemas.push(`O serviço ${s.servico} não foi encontrado.`);
			else if (!s.descricao) s.descricao = r.texto(achados.get(s.servico), 50);
		}
	}

	// Notas do SAX: relidas do banco (chave, número e total gravados são os da nota)
	for (const doc of d.documentos.filter((x) => x.nota)) {
		const jaEstava = !!atual && await existe(`SELECT 1 x FROM ${PRI()}.cte_documentos_anexos WHERE LIG_ID_CTE = :id AND LIG_ID_NOTA = :nota`, { id: n(atual.ID_CTE), nota: doc.nota }, tr);
		// CT-e anterior ligado a uma nota de entrada pelo desktop: mantém o vínculo, sem reler como nota transportada
		if (doc.tipo === 'CTE') { if (!jaEstava) doc.nota = 0; continue; }
		try { Object.assign(doc, (await c.nota(doc.nota, { filialLiberada: jaEstava ? async () => true : filialLiberada }, tr)).documento); } catch (e) {
			if (!(e instanceof c.ErroCadastroCte)) throw e;
			problemas.push(e.message);
		}
	}

	for (const doc of d.documentos.filter((x) => x.tipo === 'CTE' && !x.emissor.nome && x.emissor.cnpj)) {
		Object.assign(doc.emissor, await c.emissorDoCadastro(doc.emissor.cnpj, tr));
		if (!doc.emissor.nome) problemas.push(`Informe o nome da transportadora que emitiu o CT-e anterior ${doc.numero} (CNPJ ${documentoFormatado(doc.emissor.cnpj)}).`);
	}
	problemas.push(...referencia.conferirAnteriores(d, partes.tomador));

	let origem = null;
	if (d.referencia) {
		try {
			// A liberação da empresa já foi conferida: o CT-e de origem só vale se for dela
			origem = await c.lerOrigem(d.tipo, d.referencia, { filialLiberada: async (f) => f === d.filial, menos: atual ? n(atual.ID_CTE) : 0, transaction: tr });
			problemas.push(...origem.problemas);
			if (d.tipo === '3') problemas.push(...referencia.conferirSubstituto(d, origem.cte, partes));
			else if (d.servico !== origem.cte.servico) problemas.push(`O complemento tem de ter o mesmo tipo de serviço do CT-e ${origem.cte.numero} (${t.TIPOS_SERVICO[origem.cte.servico] || 'outro'}).`);
		} catch (e) {
			if (!(e instanceof c.ErroCadastroCte)) throw e;
			problemas.push(`O CT-e a ${d.tipo === '1' ? 'complementar' : 'substituir'} não foi encontrado nesta empresa.`);
		}
	}

	const financeiro = transacao && String(transacao.GERA_FINANCEIRO) === 'S';
	if (financeiro) {
		problemas.push(...r.conferirParcelas(d));
		const tipos = [...new Set(d.parcelas.map((x) => x.tipo).filter(Boolean))];
		if (tipos.length) {
			const achados = new Set((await b.consultar(`SELECT CODIGO c FROM ${b.FIN()}.tip_rece WHERE CODIGO IN (:tipos)`, { tipos }, tr)).map((x) => n(x.c)));
			for (const x of tipos) if (!achados.has(x)) problemas.push(`O tipo de recebimento ${x} não foi encontrado.`);
		}
	} else d.parcelas = [];
	return { problemas, empresa, transacao, serie, tomador, financeiro, origem };
}

/** Número do CT-e conforme a numeração da série, com a série travada. */
async function numerar(d, { atual, transaction: tr }) {
	const [s] = await b.consultar(`SELECT NUM_AUTO, ULT_NF FROM ${PRI()}.series WHERE CODIGO = :serie FOR UPDATE`, { serie: d.serie }, tr);
	const numeracao = String((s && s.NUM_AUTO) || '0');
	const informado = [t.NUMERACAO.MANUAL, t.NUMERACAO.SUGERIDA].includes(numeracao);
	const recusar = (status, msg) => { throw new c.ErroCadastroCte(status, msg, { erros: [msg] }); };
	let numero = atual ? n(atual.NUMERO_CTE) : 0;
	// Rejeitado já levou o número ao SysNF e à SEFAZ: mantém
	if (informado && d.numero && !(atual && atual.SITUACAO_CTE === 'R')) numero = d.numero;
	if (!numero && numeracao === t.NUMERACAO.MANUAL) recusar(422, 'Informe o número do CT-e: a série é de número informado.');
	const usado = (num) => existe(`SELECT 1 x FROM ${PRI()}.cad_cte WHERE LIG_ID_SERIE = :serie AND NUMERO_CTE = :numero AND ID_CTE <> :id LIMIT 1`, { serie: d.serie, numero: num, id: atual ? n(atual.ID_CTE) : 0 }, tr);
	if (!numero) {
		numero = n(s && s.ULT_NF) + 1;
		for (let i = 0; i < 5000 && (await usado(numero)); i++) numero++;
	}
	if (await usado(numero)) recusar(409, `Já existe o CT-e nº ${numero} nesta série.`);
	if (numero > 999999999) recusar(422, 'O número do CT-e passa de 999.999.999.');
	return { numero, avancar: !atual && numeracao !== t.NUMERACAO.MANUAL };
}

/** Colunas de cad_cte. Pura. */
function valores(d, { numero, tomador, emitente, plano, impostos: i }) {
	return {
		LIG_ID_FILIAL: d.filial, LIG_ID_TRANSACAO: d.transacao, LIG_ID_SERIE: d.serie, NUMERO_CTE: numero, LIG_ID_VENDEDOR: d.vendedor,
		DATA_EMISSAO: d.data_emissao, DATA_SAIDA_ENTRADA: d.data_saida, DATA_PREVISAO_ENTREGA: d.data_previsao || '0000-00-00', COMPETENCIA: b.competencia(d.data_emissao),
		CFOP: `${d.cfop[0]}.${d.cfop.slice(1)}`, TIPO_CTE: d.tipo, TIPO_SERV: d.servico, TIPO_MODAL: '1',
		OBS_SUBSTITUICAO: d.tipo === '3' ? d.observacao_substituicao : null,
		UF_ENVIO: d.envio.uf, COD_MUN_ENVIO: d.envio.municipio, UF_INI: d.inicio.uf, COD_MUN_INI: d.inicio.municipio, UF_FIM: d.fim.uf, COD_MUN_FIM: d.fim.municipio,
		RETIRA: d.retira ? 'S' : 'N', IND_IE_TOMADOR: d.tomador.contribuinte, TOMADOR_RESPONSAVEL: d.tomador.papel, LIG_ID_TOMADOR: tomador,
		ID_EMITENTE: emitente, ID_REMETENTE: d.remetente, ID_DESTINATARIO_CLIENTE: d.destinatario, ID_EXPEDIDOR: d.expedidor, ID_RECEBEDOR: d.recebedor,
		TOTAL_PRESTACAO_SERVICO: d.total, TOTAL_RECEBER: d.total, TOTAL_CARGA: d.carga.valor, PRODUTO_PREDOMINANTE: d.carga.produto, OUTRAS_CARAC_CARGA: d.carga.outras,
		RNTRC: d.rntrc, OBSERVACOES: d.observacoes, IMPORTOU_XML: d.importou_xml ? 'S' : 'N', MODALIDADE_FRETE: d.frete,
		QTDE_PARCELAS: d.parcelas.length, DIAS_PRIMEIRA: d.parcelas.length ? d.forma.dias_primeira : 0, INTERVALO_PARCELAS: d.parcelas.length ? d.forma.intervalo : 0,
		PRAZO_MEDIO: r.prazoMedio(d.data_emissao, d.parcelas), LIG_ID_PLANO: plano,
		TRIBUTOS: d.impostos.calcular ? 'S' : 'N', REGRA_ICMS_CTE_ID: i.icms.regra || null, COD_CST: i.icms.cst, VALOR_BC_ICMS: i.icms.base, ALIQ_ICMS: i.icms.aliquota,
		PERC_REDUCAO_BC: i.icms.reducao, ALIQUOTA_INCIDENCIA_ICMS: i.icms.incidencia, VALOR_ICMS: i.icms.valor, CODIGO_BENEFICIO_FISCAL: i.icms.beneficio || null,
		REGRA_PIS_COFINS_ID: i.pis_cofins.regra, BASE_PIS_COFINS: i.pis_cofins.base, ALIQUOTA_PIS: i.pis_cofins.aliq_pis, ALIQUOTA_COFINS: i.pis_cofins.aliq_cofins,
		VALOR_PIS: i.pis_cofins.valor_pis, VALOR_COFINS: i.pis_cofins.valor_cofins, ID_MOTORISTA: d.motorista || null, ID_VEICULO: d.veiculo || null,
	};
}

async function gravarFilhas(id, d, { impostos: i, origem, transaction: tr }) {
	for (const [tabela, coluna] of FILHAS) {
		// Sem cálculo de IBS/CBS, o banco pode nem ter a tabela
		if (tabela === 'cte_ibscbs' && !(await existe(`SELECT 1 x FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cte_ibscbs'`, { banco: String(PRI()).replace(/`/g, '') }, tr))) continue;
		await b.executar(`DELETE FROM ${PRI()}.${tabela} WHERE ${coluna} = :id`, { id }, tr);
	}
	for (const x of d.servicos) await colunas.inserir(tr, b.PRI, 'cte_composicao_servico', { LIG_ID_CTE: id, LIG_ID_SERVICO: x.servico, VALOR: x.valor, DESCRICAO: x.descricao });
	for (const x of d.carga.itens) await colunas.inserir(tr, b.PRI, 'cte_itens_carga', { LIG_ID_CTE: id, QUANTIDADE: x.quantidade, UNIDADE: x.unidade, TIPO_MEDIDA: x.tipo_medida });
	for (const x of d.documentos) {
		await colunas.inserir(tr, b.PRI, 'cte_documentos_anexos', {
			LIG_ID_CTE: id, LIG_ID_NOTA: x.nota, TIPO_DOC: x.tipo, NUMERO_DOC: x.numero.slice(0, 10), CHAVE_NFE: x.tipo === 'OUT' ? '' : x.chave, DATA_EMISSAO: x.data_emissao || '0000-00-00', TOTAL_NOTA: x.total,
			NOME_EMISSOR: x.emissor.nome.slice(0, 100), IE_EMISSOR: x.emissor.ie, UF_EMISSOR: x.emissor.uf, CNPJ_EMISSOR: x.emissor.cnpj ? documentoFormatado(x.emissor.cnpj) : '',
		});
	}
	if (d.tipo === '1') await colunas.inserir(tr, b.PRI, 'cte_complementar', { LIG_ID_CTE: id, ID_CTE_REFERENCIADO: origem.cte.codigo });
	// O substituído fica nos documentos com o tipo SUB, por último, e LIG_ID_NOTA é o código do CT-e (como o desktop)
	if (d.tipo === '3') {
		const o = origem.cte;
		await colunas.inserir(tr, b.PRI, 'cte_documentos_anexos', {
			LIG_ID_CTE: id, LIG_ID_NOTA: o.codigo, TIPO_DOC: 'SUB', NUMERO_DOC: String(o.numero), CHAVE_NFE: o.chave, DATA_EMISSAO: o.data_emissao || '0000-00-00', TOTAL_NOTA: o.total,
			NOME_EMISSOR: '', IE_EMISSOR: '', UF_EMISSOR: '', CNPJ_EMISSOR: '',
		});
	}
	if (i.ibscbs) await colunas.inserir(tr, b.PRI, 'cte_ibscbs', { CTE_ID: id, ...linhaIbsCbs(i.ibscbs) });
}

/** Parcelas e os títulos a receber do tomador. */
async function gravarFinanceiro(id, d, { banco, numero, plano, transaction: tr }) {
	if (!d.parcelas.length) return [];
	const agora = b.agora();
	const titulos = await gravarTitulosReceber(tr, {
		filial: d.filial, cliente: banco.tomador, nota: 0, numero, serie: { CODIGO: d.serie, NOME: banco.serie.NOME }, plano, depart: banco.transacao.DEPART, vendedor: d.vendedor,
		historico: b.ascii(`Recebimento gerado no Faturamento do CTE: ${numero}, Total Servico: ${b.moeda(d.total)}`), empresa: banco.empresa,
		hoje: { data: agora.data, competencia: b.competencia(d.data_emissao) },
		parcelas: d.parcelas.map((x) => ({ parcela: x.parcela, valor: x.valor, vencimento: x.vencimento, tipo_recebimento: x.tipo })),
	});
	for (const [i, x] of d.parcelas.entries()) {
		await colunas.inserir(tr, b.PRI, 'cte_parcelas', { LIG_ID_CTE: id, LIG_ID_TIPRECE: x.tipo, PARCELA: x.parcela, VALOR: x.valor, DATA_VENCIMENTO: x.vencimento, LIG_CODIGO_CT_RECEB: titulos[i].codigo });
	}
	return titulos.map((x) => x.codigo);
}

const mesFechado = (m) => new c.ErroCadastroCte(409, m);
const recusar = (problemas) => {
	const unicos = [...new Set(problemas)];
	throw new c.ErroCadastroCte(422, `Corrija antes de gravar:<br>- ${unicos.join('<br>- ')}`, { erros: unicos });
};

/**
 * Inclui (sem id) ou altera o CT-e.
 * @param {object} body corpo da tela  @param {object} opcoes { req, filialLiberada, id, transacao (externa) }
 * @returns {Promise<{ codigo, numero, titulos: number[], avisos: string[] }>}
 */
async function salvar(body, { req = {}, filialLiberada, id = null, transacao = null } = {}) {
	await c.exigirEstrutura();
	const { dados: d, problemas } = r.normalizar(body);
	return b.emTransacao(transacao, async (tr) => {
		let atual = null;
		if (id !== null) {
			[atual] = await b.consultar(`SELECT * FROM ${PRI()}.cad_cte WHERE ID_CTE = :id AND ID_CTE <> 0 FOR UPDATE`, { id: n(id) }, tr);
			if (!atual || !(await filialLiberada(n(atual.LIG_ID_FILIAL)))) throw new c.ErroCadastroCte(404, 'CT-e não encontrado.');
			const motivo = r.motivoBloqueio(atual, await titulosDoCte(n(id), tr));
			if (motivo) throw new c.ErroCadastroCte(409, motivo);
			d.filial = n(atual.LIG_ID_FILIAL);
			d.serie = n(atual.LIG_ID_SERIE);
			await travaFiscal.exigirCtes(n(id), 'alterar o CT-e', mesFechado, tr);
		}
		const banco = await conferirNoBanco(d, { req, atual, filialLiberada, transaction: tr });
		const calculo = banco.empresa && (d.total > 0 || d.tipo === '1') && t.UFS.includes(d.inicio.uf) && t.UFS.includes(d.fim.uf) ? await impostos.doCte(d, tr) : null;
		const todos = [...problemas, ...banco.problemas, ...(calculo ? calculo.erros : [])];
		if (todos.length || !calculo) recusar(todos.length ? todos : ['Dados do CT-e incompletos.']);

		await travaFiscal.exigirNovos({ filial: d.filial, serie: d.serie, data: d.data_saida }, atual ? 'passar o CT-e para esse mês' : 'incluir o CT-e', mesFechado, tr);
		const { numero, avancar } = await numerar(d, { atual, transaction: tr });
		const plano = n(banco.transacao.CENTRO_CUSTO);
		const linha = valores(d, { numero, tomador: banco.tomador, emitente: await c.clientePorDocumento(banco.empresa.CNPJ, tr), plano, impostos: calculo });
		let codigo = n(id);
		if (atual) {
			for (const x of await titulosDoCte(codigo, tr)) await titulo.excluirReceberGerado(tr, x.codigo);
			await colunas.atualizar(tr, b.PRI, 'cad_cte', linha, { ID_CTE: codigo });
		} else {
			codigo = n(await colunas.inserir(tr, b.PRI, 'cad_cte', { ...linha, HORA_EMISSAO: b.agora().hora, CHAVE_CTE: '', SITUACAO_CTE: 'N', AMBIENTE_CTE: 0, CANCELADA: 'N', DIGEST_VALUE_CTE: '', ULT_MOTIVO_CTE: '' }));
			if (!codigo) throw new Error('Não foi possível obter o código do CT-e gravado.');
			if (avancar) await b.executar(`UPDATE ${PRI()}.series SET ULT_NF = GREATEST(ULT_NF, :numero) WHERE CODIGO = :serie`, { numero, serie: d.serie }, tr);
		}
		await gravarFilhas(codigo, d, { impostos: calculo, origem: banco.origem, transaction: tr });
		const titulos = await gravarFinanceiro(codigo, d, { banco, numero, plano, transaction: tr });
		return { codigo, numero, titulos, avisos: [...(banco.origem ? banco.origem.avisos : []), ...calculo.avisos] };
	});
}

/** Impostos e avisos do que está na tela, sem gravar (mostrados enquanto o usuário preenche). */
async function calcularImpostos(body) {
	const { dados: d } = r.normalizar(body);
	const faltam = [];
	if (!d.filial) faltam.push('a empresa');
	if (!d.destinatario) faltam.push('o destinatário');
	if (!t.UFS.includes(d.inicio.uf) || !t.UFS.includes(d.fim.uf)) faltam.push('as UFs de início e término');
	if (!(d.total > 0) && !(d.tipo === '1' && !d.impostos.calcular)) faltam.push('o valor dos serviços');
	if (faltam.length) return { pronto: false, faltam };
	return { pronto: true, ...(await impostos.doCte(d)) };
}

module.exports = { salvar, calcularImpostos, conferirNoBanco, numerar, valores };
