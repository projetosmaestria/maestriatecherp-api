const b = require('../../financeiro/baixa/banco');
const helper = require('../../../utils/helper.util');
const transacoesVendedor = require('../../fiscal/tributacao/transacao_venda');
const t = require('./tabelas');
const r = require('./regras');
const c = require('./consulta');
const exigencias = require('./exigencias');
const pagamento = require('./pagamento');
const pagamentoFrete = require('./pagamento_frete');

/*
 * Gravação do MDF-e (btnGravarClick do SAX desktop, u_cadastroMDFE.pas), tudo numa transação: cad_mdfe e as filhas
 * (condutores, CIOT, documentos, percurso, cidades de descarregamento, seguros e pagamento do frete). Na alteração, as filhas são apagadas e
 * gravadas de novo, como no desktop. Não transmite: a transmissão é pelo SysNF
 * (services/fiscal/sysnf/mdfe.js).
 *
 * Diferente do desktop (correções):
 *   - alterar só MDF-e não transmitido ou rejeitado e sem protocolo, conferido de novo com o registro travado (o
 *     desktop podia gravar por cima de um MDF-e transmitido em outra estação);
 *   - na alteração, a empresa e a série não mudam (a numeração é da série); o número só muda nas séries de número
 *     informado ou sugerido;
 *   - número da série tirado com a série travada, sem repetir número já usado na série, e o último número só avança;
 *   - os dados do proprietário do veículo de terceiro são gravados na inclusão (o desktop gravava em branco e só os
 *     gravava ao alterar);
 *   - nota própria conferida no banco (mesma matriz/filial, não cancelada, com chave) e a chave gravada é a do banco.
 */

const PRI = () => b.PRI();
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** Confere no banco o que regras.js não consegue; acrescenta os problemas na lista. */
async function conferirNoBanco(d, { req, atual, transaction }) {
	const problemas = [];
	const filialLiberada = req.filialLiberada || (async () => true);
	const [emp] = await b.consultar(`SELECT FILIAL filial, TRIM(CNPJ) cnpj FROM ${PRI()}.empresas WHERE FILIAL = :filial AND SITUACAO = 'A'`, { filial: d.filial }, transaction);
	if (!emp || !(await filialLiberada(d.filial))) {
		problemas.push(`A empresa ${d.filial} não está ativa ou não está liberada para você.`);
		return { problemas };
	}

	// Transação de MDF-e (TIPO H) da empresa, ativa e liberada ao vendedor (a já gravada continua valendo ao alterar)
	const [tr] = await b.consultar(`SELECT CODIGO codigo, TIPO tipo, ATIVA ativa, CONCAT_WS(',', SERIE1, SERIE2, SERIE3, SERIE4, SERIE5) series
		FROM ${PRI()}.transacoes WHERE FILIAL = :filial AND CODIGO = :codigo`, { filial: d.filial, codigo: d.transacao }, transaction);
	const mesmaTransacao = atual && n(atual.transacao) === d.transacao;
	if (!tr || tr.tipo !== 'H' || (!mesmaTransacao && tr.ativa === 'N')) {
		problemas.push('A transação escolhida não é de MDF-e (conhecimento) desta empresa ou está inativa.');
	} else if (!mesmaTransacao) {
		const liberadas = await transacoesVendedor.liberadasAoVendedor(req, d.filial, { transaction });
		if (liberadas && !liberadas.includes(d.transacao)) problemas.push('A transação escolhida não está liberada para você.');
	}
	const seriesDaTransacao = tr ? String(tr.series || '').split(',').map(n) : [];
	const [serie] = await b.consultar(`SELECT CODIGO codigo, FILIAL filial, MOD_SINTEGRA modelo, NUM_AUTO num_auto FROM ${PRI()}.series WHERE CODIGO = :serie`,
		{ serie: d.serie }, transaction);
	if (!serie) problemas.push('Série não encontrada.');
	else if (!atual && (serie.modelo !== '58' || (tr && !seriesDaTransacao.includes(d.serie)))) problemas.push('A série escolhida não é de MDF-e (modelo 58) ou não é da transação.');

	// Municípios: da UF informada; na carga fracionada, todos da UF de descarregamento
	const codigos = [d.carregamento.municipio, d.descarregamento.municipio, ...d.municipios_descarga];
	const municipios = await c.nomesMunicipios(codigos, transaction);
	const conferirMunicipio = (codigo, uf, rotulo) => {
		const m = municipios.get(n(codigo));
		if (!m) problemas.push(`A cidade de ${rotulo} não foi encontrada.`);
		else if (m.uf !== uf) problemas.push(`A cidade de ${rotulo} (${m.nome}) não é da UF ${uf}.`);
	};
	if (d.carregamento.municipio) conferirMunicipio(d.carregamento.municipio, d.carregamento.uf, 'carregamento');
	if (d.descarregamento.municipio) conferirMunicipio(d.descarregamento.municipio, d.descarregamento.uf, 'descarregamento');
	for (const ibge of d.municipios_descarga.slice(1)) conferirMunicipio(ibge, d.descarregamento.uf, 'descarregamento da carga fracionada');

	const ufs = await c.codigosUf(d.trajeto, transaction);
	if (d.vendedor) {
		const [v] = await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo: d.vendedor }, transaction);
		if (!v) problemas.push(`O vendedor ${d.vendedor} não foi encontrado.`);
	}
	const seguradoras = await c.seguradoras(d.seguros.map((s) => s.seguradora), transaction);
	for (const s of d.seguros) if (s.seguradora && !seguradoras.has(s.seguradora)) problemas.push(`A seguradora ${s.seguradora} não foi encontrada.`);

	// Documentos próprios: relidos do banco (a chave gravada é a do banco)
	for (const doc of d.documentos.filter((x) => x.codigo > 0)) {
		try {
			const lido = await c.documento({ filial: d.filial, tipo: doc.tipo, codigo: doc.codigo }, transaction);
			if (lido.chave !== doc.chave) problemas.push(`A chave informada para o ${doc.tipo === 'CTE' ? 'CT-e' : 'faturamento'} ${doc.codigo} não é a do documento (${lido.chave}).`);
		} catch (erro) {
			if (!(erro instanceof c.ErroCadastroMdfe)) throw erro;
			problemas.push(erro.message);
		}
	}
	// Pagamento do frete: o informado no MDF-e (o da tela ou, sem o campo, o já gravado) ou o das parcelas do CT-e
	const x = r.paraExigencias(d);
	if (d.documentos.length && exigencias.transporteParaTerceiros(x)) {
		const informados = d.pagamentos || (atual ? await pagamentoFrete.ler(b.consultar, atual.codigo, transaction) : []);
		if (!informados.length) problemas.push(...exigencias.conferirPagamento(x, await pagamento.doMdfe(b.consultar, d.filial, d.documentos, transaction)));
	}
	return { problemas, municipios, ufs, seguradoras, serie };
}

/** Número do MDF-e conforme a numeração da série (NUM_AUTO), com a série travada. */
async function numerar(d, { atual, transaction }) {
	const [s] = await b.consultar(`SELECT NUM_AUTO num_auto, ULT_NF ult FROM ${PRI()}.series WHERE CODIGO = :serie FOR UPDATE`, { serie: d.serie }, transaction);
	const numeracao = String((s && s.num_auto) || '0');
	const informado = [t.NUMERACAO.MANUAL, t.NUMERACAO.SUGERIDA].includes(numeracao);
	let numero = atual ? n(atual.numero_mdfe) : 0;
	if (informado && d.numero) numero = d.numero;
	if (!numero && numeracao === t.NUMERACAO.MANUAL) throw new c.ErroCadastroMdfe(422, 'Informe o número do MDF-e: a série é de número informado.', { erros: ['Informe o número do MDF-e.'] });
	const usado = async (num) => (await b.consultar(`SELECT codigo FROM ${PRI()}.cad_mdfe WHERE serie = :serie AND numero_mdfe = :numero AND codigo <> :codigo LIMIT 1`,
		{ serie: d.serie, numero: num, codigo: atual ? n(atual.codigo) : 0 }, transaction)).length > 0;
	if (!numero) {
		// Automático: o próximo da série, pulando número já usado (o desktop pegava o próximo sem conferir)
		numero = n(s && s.ult) + 1;
		for (let i = 0; i < 1000 && (await usado(numero)); i++) numero++;
	} else if (await usado(numero)) {
		throw new c.ErroCadastroMdfe(409, `Já existe o MDF-e nº ${numero} nesta série.`, { erros: [`Já existe o MDF-e nº ${numero} nesta série.`] });
	}
	if (numero > 999999999) throw new c.ErroCadastroMdfe(422, 'Número do MDF-e acima de 999.999.999.', { erros: ['Número do MDF-e inválido.'] });
	return { numero, numeracao, atualizarSerie: !atual && numeracao !== t.NUMERACAO.MANUAL };
}

/** Colunas de cad_mdfe a partir dos dados normalizados (só as que o banco tem). */
function colunas(d, { est, seguradoras, numero }) {
	const v = d.veiculo;
	const rb = d.reboque;
	const pv = v.proprietario;
	const pr = rb && rb.proprietario;
	const primeiro = d.seguros[0];
	const seg = primeiro ? seguradoras.get(primeiro.seguradora) || {} : {};
	const valores = {
		vendedor: d.vendedor, filial: d.filial, transacao: d.transacao, serie: d.serie, numero_mdfe: numero, data_emissao: d.data_emissao,
		tipo_emitente: d.emitente, tipo_transportador: d.transportador, unidade_carga: d.unidade_carga, tipo_transporte: d.modal,
		uf_carregamento: d.carregamento.uf, municipio_carregamento: d.carregamento.municipio, uf_descarregamento: d.descarregamento.uf,
		municipio_descarregamento: d.descarregamento.municipio, info_rodo_rntrc: d.rntrc, info_rodo_codigo_agen_porto: d.codigo_porto,
		info_rodo_tipo_carroceria: v.carroceria, info_rodo_tipo_rodado: v.rodado,
		veiculo_placa: v.placa, veiculo_uf: v.uf, veiculo_tara: Math.round(v.tara), veiculo_peso_kg: r2(v.peso), veiculo_renavan: v.renavam,
		veiculo_pertence_emissor: v.proprio ? 'S' : 'N',
		veiculo_pertence_emissor_razao: pv ? pv.nome : '', veiculo_pertence_emissor_cpfcnpj: pv ? r.documentoFormatado(pv.documento) : '',
		veiculo_pertence_emissor_inscricao: pv ? pv.ie : '', veiculo_pertence_emissor_rntrc: pv ? pv.rntrc : '',
		veiculo_pertence_emissor_uf_veiculo: pv ? pv.uf : '', veiculo_pertence_emissor_tipo_proprietario: pv ? pv.tipo : '1',
		possui_reboque: rb ? '1' : '0',
		reboque_placa: rb ? rb.placa : '', reboque_tipo_carroceria: rb ? rb.carroceria : '00', reboque_uf: rb ? rb.uf : '',
		reboque_capacidade: rb ? Math.round(rb.capacidade) : 0, reboque_tara: rb ? Math.round(rb.tara) : 0, reboque_renavan: rb ? rb.renavam : '',
		// A transmissão manda os dados do proprietário do reboque quando aqui está "NÃO"
		reboque_proprietario: rb ? (rb.proprio ? 'SIM' : 'NÃO') : '',
		reboque_proprietario_razao: pr ? pr.nome : '', reboque_proprietario_cpfcnpj: pr ? r.documentoFormatado(pr.documento) : '',
		reboque_proprietario_inscricao: pr ? pr.ie : '', reboque_proprietario_rntrc: pr ? pr.rntrc : '', reboque_proprietario_uf: pr ? pr.uf : '',
		reboque_proprietario_tipo_proprietario: pr ? pr.tipo : '1',
		vale_padagio_cnpj_fornecedor: d.pedagio.fornecedor, vale_padagio_valor: r2(d.pedagio.valor), vale_padagio_resp_pagamento: d.pedagio.responsavel,
		vale_padagio_numero_comprovante: n(d.pedagio.comprovante),
		// Colunas antigas do seguro (uma só seguradora): a primeira da lista, como o desktop deixava
		responsavel_seguro: d.seguro_responsavel, seguro_responsavel: (seg.responsavel || '').slice(0, 100), seguro_cpfncpj: r.digitos(seg.cnpj),
		seguro_seguradora: (seg.nome || '').slice(0, 100), seguro_apolice: primeiro ? primeiro.apolice.slice(0, 20) : '',
		seguro_averbacao: primeiro ? primeiro.averbacao : '', seguro_cpfncpj_responsavel: seg.cpf_responsavel || '',
		total_cte: r.totaisDocumentos(d.documentos).cte, total_nfe: r.totaisDocumentos(d.documentos).nfe,
		total_valor_total_carga: d.carga.valor, total_peso_bruto: d.carga.peso, total_unidade: d.carga.unidade,
		numero_lacre: v.lacre, Observacoes: d.observacoes,
		dados1: d.dados_adicionais[0], dados2: d.dados_adicionais[1], dados3: d.dados_adicionais[2], dados4: d.dados_adicionais[3], dados5: d.dados_adicionais[4],
		numero_ciot: d.ciots.length ? Number(d.ciots[0].numero) : 0,
		CPF_CNPJ_CONTRATANTE: d.contratante.documento, NOME_CONTRATANTE: d.contratante.nome, TIPO_CARGA_PRODUTO_PREDOMINANTE: d.carga.tipo,
		NOME_PRODUTO_PREDOMINANTE: d.carga.produto, CEP_CARREGAMENTO: d.carregamento.cep, CEP_DESCARREGAMENTO: d.descarregamento.cep,
		NCM_PRODUTO_PREDOMINANTE: d.carga.ncm, QUANTIDADE_EIXOS_VEICULO: v.eixos, CARGA_FRACIONADA: d.carga_fracionada ? 'S' : 'N',
	};
	return Object.fromEntries(Object.entries(valores).filter(([coluna]) => est.tem(coluna)));
}

async function gravarFilhas(codigo, d, { est, ufs, transaction }) {
	const apagar = [
		`DELETE FROM ${PRI()}.cad_mdfe_condutor WHERE codigo_mdfe = :codigo`, `DELETE FROM ${PRI()}.cad_mdfe_ciot WHERE codigo_mdfe = :codigo`,
		`DELETE FROM ${PRI()}.cad_mdfe_xml WHERE codigo_mdfe = :codigo`, `DELETE FROM ${PRI()}.cad_mdfe_trajeto WHERE codigo_mdfe = :codigo`,
	];
	if (est.munDescarga) apagar.push(`DELETE FROM ${PRI()}.cad_mdfe_mun_descarga WHERE CODIGO_MDFE = :codigo`);
	if (est.seguros) apagar.push(`DELETE FROM ${PRI()}.mdfe_seguros WHERE CODIGO_MDFE = :codigo`);
	for (const sql of apagar) await b.executar(sql, { codigo }, transaction);

	for (const x of d.condutores) {
		await b.inserir(`INSERT INTO ${PRI()}.cad_mdfe_condutor (codigo_mdfe, nome, cpfcnpj) VALUES (:codigo, :nome, :cpf)`, { codigo, nome: x.nome, cpf: x.cpf }, transaction);
	}
	for (const x of d.ciots) {
		await b.inserir(`INSERT INTO ${PRI()}.cad_mdfe_ciot (codigo_mdfe, reponsavel, cpfcnpj, numero) VALUES (:codigo, :responsavel, :documento, :numero)`,
			{ codigo, responsavel: x.responsavel, documento: x.cpf_cnpj, numero: x.numero }, transaction);
	}
	for (const x of d.documentos) {
		await b.inserir(`INSERT INTO ${PRI()}.cad_mdfe_xml (codigo_mdfe, chave_mvto, tipo_doc, chave_acesso) VALUES (:codigo, :mvto, :tipo, :chave)`,
			{ codigo, mvto: x.codigo, tipo: x.tipo, chave: x.chave }, transaction);
	}
	for (const uf of d.trajeto) {
		await b.inserir(`INSERT INTO ${PRI()}.cad_mdfe_trajeto (codigo_mdfe, codigo_uf) VALUES (:codigo, :uf)`, { codigo, uf: ufs.get(uf) || 0 }, transaction);
	}
	if (d.carga_fracionada && est.munDescarga) {
		for (const ibge of d.municipios_descarga) {
			await b.inserir(`INSERT INTO ${PRI()}.cad_mdfe_mun_descarga (CODIGO_MDFE, CODIGO_MUNICIPIO) VALUES (:codigo, :ibge)`, { codigo, ibge }, transaction);
		}
	}
	if (est.seguros) {
		for (const s of d.seguros) {
			await b.inserir(`INSERT INTO ${PRI()}.mdfe_seguros (CODIGO_MDFE, ID_SEGURADORA, APOLICE, AVERBACAO) VALUES (:codigo, :seguradora, :apolice, :averbacao)`,
				{ codigo, seguradora: s.seguradora, apolice: s.apolice, averbacao: s.averbacao }, transaction);
		}
	}
	if (est.pagamento && d.pagamentos) await pagamentoFrete.gravar(b, codigo, d.pagamentos, transaction);
}

/**
 * Inclui (sem `id`) ou altera o MDF-e.
 * @param {object} body corpo da tela
 * @param {object} opcoes { req (userId/supervisor/restrito), filialLiberada(filial), id (codificado), transacao (externa, opcional) }
 * @returns {{ codigo: string, codigoReal: number, numero: number, incluido: boolean }}
 */
async function salvar(body, { req = {}, filialLiberada, id = null, transacao = null } = {}) {
	const est = await c.estrutura();
	const { dados: d, problemas } = r.normalizar(body, { colunas: { carga_fracionada: est.cargaFracionada, pagamento: est.pagamento } });
	const codigoAtual = id === null || id === undefined ? 0 : c.codigoReal(id);
	if (id !== null && id !== undefined && !codigoAtual) throw new c.ErroCadastroMdfe(404, 'MDF-e não encontrado.');

	return b.emTransacao(transacao, async (transaction) => {
		let atual = null;
		if (codigoAtual) {
			[atual] = await b.consultar(`SELECT codigo, filial, serie, numero_mdfe, transacao, situacao_mdfe, protocolo_mdfe FROM ${PRI()}.cad_mdfe
				WHERE codigo = :codigo FOR UPDATE`, { codigo: codigoAtual }, transaction);
			if (!atual || !(await filialLiberada(atual.filial))) throw new c.ErroCadastroMdfe(404, `MDF-e ${id} não encontrado.`);
			if (!t.EDITAVEIS.includes(String(atual.situacao_mdfe)) || n(atual.protocolo_mdfe) > 0) {
				throw new c.ErroCadastroMdfe(409, 'Este MDF-e não pode mais ser alterado: só MDF-e não transmitido ou rejeitado, sem protocolo na SEFAZ.');
			}
			// Empresa e série não mudam na alteração (a numeração é da série)
			d.filial = n(atual.filial);
			d.serie = n(atual.serie);
		}
		const banco = await conferirNoBanco(d, { req: { ...req, filialLiberada }, atual, transaction });
		const todos = [...problemas, ...banco.problemas];
		if (todos.length) throw new c.ErroCadastroMdfe(422, `Corrija antes de gravar:<br>- ${todos.join('<br>- ')}`, { erros: todos });

		const { numero, atualizarSerie } = await numerar(d, { atual, transaction });
		const valores = colunas(d, { est, seguradoras: banco.seguradoras, numero });
		let codigo = codigoAtual;
		if (atual) {
			const sets = Object.keys(valores).map((col) => `\`${col}\` = :${col}`).join(', ');
			await b.executar(`UPDATE ${PRI()}.cad_mdfe SET ${sets} WHERE codigo = :codigo_mdfe`, { ...valores, codigo_mdfe: codigo }, transaction);
		} else {
			// Hora da gravação e ambiente da NF-e da empresa, como o desktop (o ambiente da transmissão é lido de novo ao transmitir)
			const [amb] = await b.consultar(`SELECT AMBIENTE ambiente FROM ${PRI()}.param_nfe WHERE FILIAL = :filial LIMIT 1`, { filial: d.filial }, transaction).catch(() => []);
			const extras = { hora_emissao: b.agora().hora, ambiente_mdfe: [1, 2].includes(n(amb && amb.ambiente)) ? n(amb.ambiente) : 2, situacao_mdfe: 'N' };
			const todasColunas = { ...valores, ...Object.fromEntries(Object.entries(extras).filter(([col]) => est.tem(col))) };
			const nomes = Object.keys(todasColunas);
			codigo = await b.inserir(`INSERT INTO ${PRI()}.cad_mdfe (${nomes.map((col) => `\`${col}\``).join(', ')}) VALUES (${nomes.map((col) => `:${col}`).join(', ')})`,
				todasColunas, transaction);
			if (!(n(codigo) > 0)) throw new Error('Não foi possível obter o código do MDF-e gravado.');
			if (atualizarSerie) {
				await b.executar(`UPDATE ${PRI()}.series SET ULT_NF = GREATEST(ULT_NF, :numero) WHERE CODIGO = :serie AND NUM_AUTO <> '3'`,
					{ numero, serie: d.serie }, transaction);
			}
		}
		await gravarFilhas(codigo, d, { est, ufs: banco.ufs, transaction });
		return { codigo: helper.verificarCodificarPk(codigo), codigoReal: n(codigo), numero, incluido: !atual };
	});
}

module.exports = { salvar, conferirNoBanco, numerar, colunas };
