const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const ordens = require('./ordem_locacao');

/*
 * Imobiliária > Ordens de faturamento > Aluguéis: estornos e ajustes da ordem faturada (SAX desktop:
 * IMOBILIARIA/forms_consulta/u_consultaordenslocacoes.pas — ppEstornarOrdemGridClick/Estornar, popEstornar*Individual/
 * novoEstornarIndividual, ppCorrigirapartirdoctreceb1Click/CorrigirLigacaoRecebimentoComMvto — e
 * forms_cadastro/u_EditMvtoLocacoes.pas, a edição do IRRF "empresa assume"). Só regras, sem HTTP.
 *
 * Regras (aprovadas com a usuária em 02/12/2026), cada ação numa transação só, com a ordem travada (SELECT ... FOR UPDATE):
 *   - Estorno da ordem (como a rotina que roda no desktop): exclui os títulos em aberto (e o título agrupador) e as
 *     ligações; a ordem volta para "Em aberto" com o lote contábil zerado; o movimento volta para prévia; parcelas, 13º,
 *     extras, faturamento de loja e luvas voltam para "A" e continuam na ordem.
 *   - Estorno individual (parcela, 13º, extra ou faturamento de loja; uma regra só, a da rotina nova do desktop): tira a
 *     locação daquele imóvel da ordem — títulos, ligações e movimento excluídos (de todos os proprietários do imóvel);
 *     os itens voltam para "A", fora da ordem (LIG_ID_ORDEM 0). O título que também cobre outro imóvel da mesma locação
 *     leva esse imóvel junto. Se a ordem ficar sem movimento, volta para "Em aberto". Extra e faturamento de loja só
 *     quando faturados isoladamente (EX/FT); faturados com o aluguel, estorna-se a parcela.
 *   - Bloqueios (409, com a lista do que impede): título recebido, agrupado (no individual) ou cujo agrupador foi
 *     recebido, título com remessa ou nosso número, título em ordem de repasse ou movimento já repassado, I.R. alterado
 *     ("empresa assume"), lote contábil gerado e ordem de res sperata. Ordem ou item não faturado: 422.
 *   - Editar IRRF: zera (a empresa assume o I.R.) ou recalcula (volta o valor original) o I.R. de um proprietário,
 *     refaz o valor e o histórico do título e do agrupador e registra em locacao_auditoria, como o desktop.
 *   - Corrigir ligação: refaz a ligação dos títulos da ordem com o movimento (locacao_ct_receb e
 *     mvto_locacoes.LIG_CODIGO_CT_RECEB) e com o repasse (mvto_contrato_adm, SITUACAO_REPASSE e ordem de repasse).
 * Toda ação aceita `simular`: confere e devolve o que seria desfeito, sem gravar (a confirmação da tela).
 */

const ErroOrdem = ordens.ErroOrdem;
const FIN = () => `\`${bancoEmpresa.prefixo()}_financeiro\``;
const PUB = () => `\`${bancoEmpresa.prefixo()}_publico\``;
const consultar = (t, sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
const executar = (t, sql, replacements = {}) => principal.query(sql, { replacements, transaction: t });
const int = (v) => Math.trunc(Number(v) || 0);
const num = (v) => Number(v) || 0;
const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const dec2 = (v) => Math.round(num(v) * 100) / 100;
const moedaBr = (v) => num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agoraHora = () => new Date().toLocaleTimeString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const unicos = (lista) => [...new Set(lista.map(int).filter((x) => x > 0))];

const TIPOS = {
	parcela: { rotulo: 'parcela', decimo: 'N', tabela: 'locacao_parcelas', comParcela: true },
	decimo: { rotulo: '13º', decimo: 'S', tabela: 'locacao_decimo', comParcela: false },
	extra: { rotulo: 'extra', decimo: 'N', tabela: 'locacao_extras', comParcela: false, isolado: 'EX', junto: 'E' },
	faturloja: { rotulo: 'faturamento de loja', decimo: 'N', tabela: 'locacao_faturloja', comParcela: false, isolado: 'FT', junto: 'F' },
};

function bloquear(mensagem, erros) {
	throw new ErroOrdem('em_uso', mensagem, { erros });
}

/** A ordem travada para a ação (404 fora das empresas liberadas). */
async function travarOrdem(t, id, filtroFilial = '') {
	const codigo = ordens.codigoReal(id);
	const [o] = codigo ? await consultar(t, `Select O.ID_ORDEM, O.LIG_ID_FILIAL, IFNULL(O.SITUACAO, 'A') AS SITUACAO, IFNULL(O.LIG_ID_LOTE_CONTABIL, 0) AS LOTE,
			O.DESCRICAO, O.CONSIDERAR_EXTRAS, O.CONSIDERAR_FATURLOJA
		From ordens_locacao_parcelas O Where O.ID_ORDEM = :codigo ${filtroFilial} FOR UPDATE`, { codigo }) : [];
	if (!o) throw new ErroOrdem('nao_encontrado', `Ordem de aluguel ${codigo || id} não encontrada (ou de uma empresa não liberada para você).`);
	return { codigo: int(o.ID_ORDEM), filial: int(o.LIG_ID_FILIAL), situacao: txt(o.SITUACAO) || 'A', lote: int(o.LOTE), descricao: txt(o.DESCRICAO) };
}

/** Títulos (com o agrupador) e o que impede estorná-los. `individual`: título agrupado também impede. */
async function conferirTitulos(t, codigos, { individual = false } = {}) {
	const lista = unicos(codigos);
	if (!lista.length) return { titulos: [], agrupadores: [], problemas: [] };
	const titulos = await consultar(t, `Select CODIGO, FILIAL, TRIM(DOCUMENTO) DOCUMENTO, VALOR, VALOR_PAGO, IFNULL(AGRUP_DESTINO, 0) AGRUP_DESTINO,
			TRIM(IFNULL(NOME_REMESSA, '')) NOME_REMESSA, TRIM(IFNULL(NUM_BLOQUETO, '')) NUM_BLOQUETO
		From ${FIN()}.ct_receb Where CODIGO IN (:lista)`, { lista });
	const grupos = unicos(titulos.map((x) => x.AGRUP_DESTINO));
	const agrupadores = grupos.length ? await consultar(t, `Select CODIGO, FILIAL, TRIM(DOCUMENTO) DOCUMENTO, VALOR, VALOR_PAGO, AGRUP_ORIGEM,
			TRIM(IFNULL(NOME_REMESSA, '')) NOME_REMESSA, TRIM(IFNULL(NUM_BLOQUETO, '')) NUM_BLOQUETO
		From ${FIN()}.ct_receb Where AGRUP_ORIGEM IN (:grupos)`, { grupos }) : [];
	const problemas = [];
	const nome = (x) => `${txt(x.DOCUMENTO) || 'sem documento'} (código ${int(x.CODIGO)})`;
	for (const x of titulos) {
		if (num(x.VALOR_PAGO) > 0) problemas.push(`O título ${nome(x)} já foi recebido: estorne o recebimento antes.`);
		if (x.NOME_REMESSA || x.NUM_BLOQUETO) problemas.push(`O título ${nome(x)} já tem ${x.NOME_REMESSA ? 'remessa de cobrança' : 'nosso número (boleto)'}: cancele a cobrança antes.`);
		if (individual && int(x.AGRUP_DESTINO) > 0) problemas.push(`O título ${nome(x)} foi agrupado (aluguel + 13º): cancele o agrupamento antes.`);
	}
	for (const g of agrupadores) {
		if (num(g.VALOR_PAGO) > 0) problemas.push(`O título agrupado ${nome(g)}, que reúne títulos desta ordem, já foi recebido: estorne o recebimento antes.`);
		if (g.NOME_REMESSA || g.NUM_BLOQUETO) problemas.push(`O título agrupado ${nome(g)} já tem ${g.NOME_REMESSA ? 'remessa de cobrança' : 'nosso número (boleto)'}: cancele a cobrança antes.`);
	}
	const resumo = (x) => ({ codigo: int(x.CODIGO), documento: txt(x.DOCUMENTO), valor: dec2(x.VALOR) });
	return { titulos: titulos.map(resumo), agrupadores: agrupadores.map(resumo), problemas, grupos };
}

/* ---------------------------------------------------------------------------------------------------------------
 * Estorno da ordem
 * ------------------------------------------------------------------------------------------------------------- */

async function estornarOrdem(id, { filtroFilial = '', simular = false } = {}) {
	return principal.transaction(async (t) => {
		const o = await travarOrdem(t, id, filtroFilial);
		const codigo = o.codigo;
		const tipos = (await consultar(t, 'Select DISTINCT TIPO_LANCAMENTO tipo From mvto_locacoes Where LIG_ID_ORDEM = :codigo', { codigo })).map((x) => txt(x.tipo));
		if (tipos.length === 1 && tipos[0] === 'R') {
			bloquear('Esta ordem é de res sperata: o estorno é feito no contrato de locação (Mais ações > Res sperata > Estornar faturamento).',
				['Ordem de res sperata.']);
		}
		if (o.situacao !== 'F') throw new ErroOrdem('invalido', `A ordem ${codigo} não foi faturada definitivamente: não há o que estornar.`, { erros: ['Ordem não faturada.'] });
		const problemas = [];
		if (o.lote > 0) problemas.push(`A ordem já está no lote contábil ${o.lote}: exclua o lote contábil antes.`);
		const [ir] = await consultar(t, 'Select COUNT(*) n From mvto_locacoes Where LIG_ID_ORDEM = :codigo And VALOR_ORIGINAL > 0', { codigo });
		if (int(ir.n)) problemas.push('Há valores do imposto de renda desta ordem que foram alterados (empresa assume): recalcule o IRRF antes.');
		const [rep] = await consultar(t, `Select MAX(IF(SITUACAO_REPASSE = 'F', 1, 0)) f, MAX(LIG_ID_ORDEM_ADM) adm From mvto_locacoes Where LIG_ID_ORDEM = :codigo`, { codigo });
		const [lig] = await consultar(t, 'Select MAX(LIG_ID_ORDEM_CONTRATO_ADM) adm From locacao_ct_receb Where LIG_ID_ORDEM_LOCACAO = :codigo', { codigo });
		if (int(rep.f)) problemas.push('O repasse ao proprietário de lançamentos desta ordem já foi feito em definitivo.');
		const admRep = int(lig.adm) || int(rep.adm);
		if (admRep) problemas.push(`Há títulos desta ordem na ordem de repasse ${admRep}: tire-os do repasse antes.`);
		const codigos = [
			...(await consultar(t, 'Select DISTINCT LIG_CODIGO_CT_RECEB c From locacao_ct_receb Where LIG_ID_ORDEM_LOCACAO = :codigo And LIG_CODIGO_CT_RECEB > 0', { codigo })),
			...(await consultar(t, 'Select DISTINCT LIG_CODIGO_CT_RECEB c From mvto_locacoes Where LIG_ID_ORDEM = :codigo And LIG_CODIGO_CT_RECEB > 0', { codigo })),
		].map((x) => x.c);
		const conf = await conferirTitulos(t, codigos);
		problemas.push(...conf.problemas);
		if (problemas.length) bloquear(`Não é possível estornar a ordem ${codigo}:<br>${problemas.join('<br>')}`, problemas);
		const plano = { codigo, titulos: conf.titulos, agrupadores: conf.agrupadores };
		if (simular) return { ...plano, simulado: true };

		if (conf.grupos.length) {
			await executar(t, `Delete from ${FIN()}.ct_receb Where AGRUP_ORIGEM IN (:grupos) And IFNULL(VALOR_PAGO, 0) = 0`, { grupos: conf.grupos });
		}
		const lista = conf.titulos.map((x) => x.codigo);
		if (lista.length) await executar(t, `Delete from ${FIN()}.ct_receb Where CODIGO IN (:lista) And IFNULL(VALOR_PAGO, 0) = 0`, { lista });
		await executar(t, 'Delete from locacao_ct_receb Where LIG_ID_ORDEM_LOCACAO = :codigo', { codigo });
		for (const tabela of ['locacao_parcelas', 'locacao_decimo', 'locacao_extras', 'locacao_faturloja', 'locacao_luvas']) {
			await executar(t, `Update ${tabela} set SITUACAO = 'A', LIG_ID_MVTO_LOCA = 0 Where LIG_ID_ORDEM = :codigo`, { codigo });
		}
		await executar(t, `Update ordens_locacao_parcelas Set SITUACAO = 'A', LIG_ID_LOTE_CONTABIL = 0 Where ID_ORDEM = :codigo`, { codigo });
		await executar(t, `Update mvto_locacoes set DEFINITIVO = 'N', LIG_CODIGO_CT_RECEB = 0 Where LIG_ID_ORDEM = :codigo`, { codigo });
		return { ...plano, logs: [['5', `ESTORNO FATURAMENTO LOCAÇÃO NR. ${codigo}`]] };
	});
}

/* ---------------------------------------------------------------------------------------------------------------
 * Estorno individual
 * ------------------------------------------------------------------------------------------------------------- */

async function estornarIndividual(id, dados = {}, { filtroFilial = '', simular = false } = {}) {
	const tipo = TIPOS[dados.tipo];
	if (!tipo) throw new ErroOrdem('invalido', 'Informe o que estornar: parcela, 13º, extra ou faturamento de loja.', { erros: ['tipo'] });
	const locacao = int(dados.locacao);
	const imovel = int(dados.imovel);
	const parcela = int(dados.parcela);
	if (!locacao || !imovel || (tipo.comParcela && !parcela)) {
		throw new ErroOrdem('invalido', 'Informe a locação, o imóvel' + (tipo.comParcela ? ' e a parcela' : '') + ' a estornar.', { erros: ['item'] });
	}
	return principal.transaction(async (t) => {
		const o = await travarOrdem(t, id, filtroFilial);
		const codigo = o.codigo;
		if (o.situacao !== 'F') throw new ErroOrdem('invalido', `A ordem ${codigo} não foi faturada definitivamente.`, { erros: ['Ordem não faturada.'] });
		const [item] = await consultar(t, `Select MAX(IF(SITUACAO = 'F', 1, 0)) faturado, COUNT(*) n From ${tipo.tabela}
			Where LIG_ID_ORDEM = :codigo And LIG_ID_LOCACAO = :locacao And LIG_ID_IMOVEL = :imovel${tipo.comParcela ? ' And PARCELA = :parcela' : ''}`,
		{ codigo, locacao, imovel, parcela });
		if (!int(item.n)) throw new ErroOrdem('nao_encontrado', `Não há ${tipo.rotulo} da locação ${locacao} neste imóvel na ordem ${codigo}.`);
		if (!int(item.faturado)) throw new ErroOrdem('invalido', `Este ${tipo.rotulo} não foi faturado definitivamente.`, { erros: ['Item não faturado.'] });
		if (tipo.isolado) {
			const [isolado] = await consultar(t, `Select COUNT(*) n From mvto_locacoes Where LIG_ID_ORDEM = :codigo And LIG_ID_LOCACAO = :locacao
				And LIG_ID_IMOVEL = :imovel And TIPO_LANCAMENTO = :tl`, { codigo, locacao, imovel, tl: tipo.isolado });
			if (!int(isolado.n)) {
				const [junto] = await consultar(t, `Select MAX(PARCELA) p From mvto_locacoes Where LIG_ID_ORDEM = :codigo And LIG_ID_LOCACAO = :locacao
					And LIG_ID_IMOVEL = :imovel And TIPO_LANCAMENTO IN (:tipos)`, { codigo, locacao, imovel, tipos: [tipo.junto, 'P'] });
				bloquear(`Este ${tipo.rotulo} foi faturado junto com o aluguel${int(junto.p) ? `, parcela ${int(junto.p)}` : ''}: estorne a parcela do aluguel a que ele está ligado.`,
					[`${tipo.rotulo} faturado junto com o aluguel.`]);
			}
		}
		// Imóveis atingidos: o do item e os que dividem títulos com ele na mesma locação
		let imoveis = [imovel];
		let codigos = [];
		for (let volta = 0; volta < 5; volta++) {
			const ids = (await consultar(t, `Select ID_CONTROLE id, LIG_CODIGO_CT_RECEB c From mvto_locacoes Where LIG_ID_ORDEM = :codigo And LIG_ID_LOCACAO = :locacao
				And LIG_ID_IMOVEL IN (:imoveis) And DECIMO = :decimo`, { codigo, locacao, imoveis, decimo: tipo.decimo }));
			const ligados = ids.length ? await consultar(t, `Select DISTINCT LIG_CODIGO_CT_RECEB c From locacao_ct_receb Where LIG_ID_ORDEM_LOCACAO = :codigo
				And LIG_ID_MVTO_LOCA IN (:mv) And LIG_CODIGO_CT_RECEB > 0`, { codigo, mv: ids.map((x) => int(x.id)) }) : [];
			codigos = unicos([...ids.map((x) => x.c), ...ligados.map((x) => x.c)]);
			const outros = codigos.length ? unicos((await consultar(t, `Select DISTINCT M.LIG_ID_IMOVEL i From locacao_ct_receb L Join mvto_locacoes M On M.ID_CONTROLE = L.LIG_ID_MVTO_LOCA
				Where L.LIG_CODIGO_CT_RECEB IN (:codigos) And M.LIG_ID_ORDEM = :codigo And M.LIG_ID_LOCACAO = :locacao`, { codigos, codigo, locacao })).map((x) => x.i)) : [];
			const novos = outros.filter((i) => !imoveis.includes(i));
			if (!novos.length) break;
			imoveis = [...imoveis, ...novos];
		}
		const escopo = { codigo, locacao, imoveis, decimo: tipo.decimo };
		const ONDE = 'LIG_ID_ORDEM = :codigo And LIG_ID_LOCACAO = :locacao And LIG_ID_IMOVEL IN (:imoveis) And DECIMO = :decimo';
		const problemas = [];
		if (o.lote > 0) problemas.push(`A ordem já está no lote contábil ${o.lote}: exclua o lote contábil antes.`);
		const [mv] = await consultar(t, `Select SUM(TIPO_LANCAMENTO = 'IR' And VALOR_ORIGINAL > 0) ir, MAX(IF(SITUACAO_REPASSE = 'F', 1, 0)) f, MAX(LIG_ID_ORDEM_ADM) adm,
			COUNT(DISTINCT IF(REPASSAR = 'S', LIG_ID_PROPRIETARIO, NULL)) props From mvto_locacoes Where ${ONDE}`, escopo);
		if (int(mv.ir)) problemas.push('O valor do imposto de renda desta locação foi alterado (empresa assume): recalcule o IRRF antes.');
		if (int(mv.f)) problemas.push('O repasse ao proprietário desta locação já foi feito em definitivo.');
		const [lig] = codigos.length ? await consultar(t, 'Select MAX(LIG_ID_ORDEM_CONTRATO_ADM) adm From locacao_ct_receb Where LIG_CODIGO_CT_RECEB IN (:codigos)', { codigos }) : [{}];
		const adm = int(lig.adm) || int(mv.adm);
		if (adm) problemas.push(`Há títulos desta locação na ordem de repasse ${adm}: tire-os do repasse antes.`);
		const conf = await conferirTitulos(t, codigos, { individual: true });
		problemas.push(...conf.problemas);
		if (problemas.length) bloquear(`Não é possível estornar este ${tipo.rotulo}:<br>${problemas.join('<br>')}`, problemas);
		const nomes = (await consultar(t, 'Select TRIM(NUMERO) n From boxes Where ID_BOX IN (:imoveis) Order By NUMERO', { imoveis })).map((x) => txt(x.n));
		const plano = {
			codigo, tipo: dados.tipo, locacao, imoveis, imoveis_nomes: nomes, parcela, proprietarios: int(mv.props), titulos: conf.titulos,
			outros_imoveis: imoveis.length > 1,
		};
		if (simular) return { ...plano, simulado: true };

		if (codigos.length) {
			await executar(t, `Delete from ${FIN()}.ct_receb Where CODIGO IN (:codigos) And IFNULL(VALOR_PAGO, 0) = 0 And (AGRUP_DESTINO IS NULL Or AGRUP_DESTINO = 0)`, { codigos });
			await executar(t, 'Delete from locacao_ct_receb Where LIG_CODIGO_CT_RECEB IN (:codigos)', { codigos });
		}
		const tabelas = tipo.decimo === 'S' ? ['locacao_decimo'] : ['locacao_parcelas', 'locacao_extras', 'locacao_faturloja'];
		for (const tabela of tabelas) {
			await executar(t, `Update ${tabela} set SITUACAO = 'A', LIG_ID_MVTO_LOCA = 0, LIG_ID_ORDEM = 0
				Where LIG_ID_ORDEM = :codigo And LIG_ID_LOCACAO = :locacao And LIG_ID_IMOVEL IN (:imoveis)`, escopo);
		}
		await executar(t, `Delete from mvto_locacoes Where ${ONDE}`, escopo);
		const [resta] = await consultar(t, 'Select COUNT(*) n, SUM(LIG_ID_LOCACAO = :locacao) daLocacao From mvto_locacoes Where LIG_ID_ORDEM = :codigo', { codigo, locacao });
		// A locação sai do filtro da ordem só quando não sobrou nenhum lançamento dela
		if (!int(resta.daLocacao)) await executar(t, 'Delete from ordens_locacao_filtro Where LIG_ID_ORDEM = :codigo And LIG_ID_LOCACAO = :locacao', { codigo, locacao });
		const vazia = !int(resta.n);
		if (vazia) await executar(t, `Update ordens_locacao_parcelas Set SITUACAO = 'A', LIG_ID_LOTE_CONTABIL = 0 Where ID_ORDEM = :codigo`, { codigo });
		const listaTitulos = conf.titulos.map((x) => x.codigo).join(', ');
		const lugar = `${locacao}/${nomes.join(', ')}`;
		const texto = {
			parcela: `ESTORNO INDIVIDUAL PARCELA DA LOCAÇÃO NR.${lugar}, Parcela: ${parcela}, Ordem: ${codigo}, Títulos: ${listaTitulos}`,
			decimo: `ESTORNO INDIVIDUAL PARCELA DÉCIMO NR.${lugar}, Parcela: ${parcela}, Ordem: ${codigo}, Títulos: ${listaTitulos}`,
			extra: `ESTORNO INDIVIDUAL EXTRA DA LOCAÇÃO NR.${lugar}, Ordem: ${codigo}, Títulos: ${listaTitulos}`,
			faturloja: `ESTORNO INDIVIDUAL FATURAMENTO LOJA DA LOCAÇÃO NR.${lugar}, Ordem: ${codigo}, Títulos: ${listaTitulos}`,
		}[dados.tipo];
		const logs = [['5', texto]];
		if (vazia) logs.push(['5', `ESTORNO GERAL ORDEM LOCAÇÃO: ${codigo}`]);
		return { ...plano, ordem_vazia: vazia, logs };
	});
}

/* ---------------------------------------------------------------------------------------------------------------
 * Editar IRRF (empresa assume)
 * ------------------------------------------------------------------------------------------------------------- */

async function editarIrrf(id, dados = {}, { filtroFilial = '', simular = false, usuario = 0 } = {}) {
	const acao = dados.acao === 'recalcular' ? 'recalcular' : dados.acao === 'zerar' ? 'zerar' : '';
	if (!acao) throw new ErroOrdem('invalido', 'Informe a ação: zerar (a empresa assume o I.R.) ou recalcular.', { erros: ['acao'] });
	const alvo = { locacao: int(dados.locacao), imovel: int(dados.imovel), proprietario: int(dados.proprietario), decimo: dados.decimo === 'S' ? 'S' : 'N' };
	if (!alvo.locacao || !alvo.imovel) throw new ErroOrdem('invalido', 'Informe a locação, o imóvel e o proprietário do I.R.', { erros: ['item'] });
	return principal.transaction(async (t) => {
		const o = await travarOrdem(t, id, filtroFilial);
		const codigo = o.codigo;
		if (o.situacao !== 'F') throw new ErroOrdem('invalido', 'A edição do IRRF é feita depois de faturar a ordem definitivamente.', { erros: ['Ordem não faturada.'] });
		const escopo = { codigo, ...alvo };
		const ONDE = 'LIG_ID_ORDEM = :codigo And LIG_ID_LOCACAO = :locacao And LIG_ID_IMOVEL = :imovel And LIG_ID_PROPRIETARIO = :proprietario And DECIMO = :decimo';
		const [ir] = await consultar(t, `Select ID_CONTROLE, VALOR, BASE_CALCULO_IR, IFNULL(VALOR_ORIGINAL, 0) VALOR_ORIGINAL, IFNULL(BASE_ORIGINAL, 0) BASE_ORIGINAL, EMPRESA_ASSUME
			From mvto_locacoes Where ${ONDE} And TIPO_LANCAMENTO = 'IR'`, escopo);
		if (!ir) throw new ErroOrdem('nao_encontrado', 'Não há lançamento de I.R. deste proprietário nesta locação e imóvel da ordem.');
		const [p] = await consultar(t, `Select L.LIG_CODIGO_CT_RECEB c, IFNULL(L.LIG_ID_ORDEM_CONTRATO_ADM, 0) adm From mvto_locacoes A
			Join locacao_ct_receb L On L.LIG_ID_MVTO_LOCA = A.ID_CONTROLE And L.DECIMO = A.DECIMO
			Where A.LIG_ID_ORDEM = :codigo And A.TIPO_LANCAMENTO = 'P' And A.LIG_ID_LOCACAO = :locacao And A.LIG_ID_IMOVEL = :imovel
				And A.LIG_ID_PROPRIETARIO = :proprietario And A.DECIMO = :decimo Limit 1`, escopo);
		if (!p || !int(p.c)) bloquear('O título do aluguel deste proprietário não foi encontrado: use "Corrigir ligação desta ordem" antes.', ['Título não encontrado.']);
		const problemas = [];
		if (int(p.adm)) problemas.push(`O título está na ordem de repasse ${int(p.adm)}: tire-o do repasse antes.`);
		const conf = await conferirTitulos(t, [p.c]);
		problemas.push(...conf.problemas);
		if (acao === 'recalcular' && !num(ir.VALOR_ORIGINAL) && !num(ir.BASE_ORIGINAL)) {
			problemas.push('O I.R. deste lançamento não foi zerado: não há valor original para voltar.');
		}
		if (problemas.length) bloquear(`Não é possível ${acao === 'zerar' ? 'zerar' : 'recalcular'} o IRRF:<br>${problemas.join('<br>')}`, problemas);

		const linha = async (tl) => (await consultar(t, `Select M.EXERCICIO, M.COMPETENCIA, M.VALOR, M.VALOR_ALUGUEL, M.VALOR_DESCONTO, M.DEB_CRE, TRIM(M.OBSERVACAO) OBSERVACAO,
				TRIM(BO.NUMERO) IMOVEL, TRIM(F.RAZAO_SOCIAL) PROPRIETARIO, TRIM(F.CNPJ) CNPJ
			From mvto_locacoes M Left Join boxes BO On BO.ID_BOX = M.LIG_ID_IMOVEL Left Join ${PUB()}.cad_forn F On F.CODIGO = M.LIG_ID_PROPRIETARIO
			Where M.LIG_ID_ORDEM = :codigo And M.LIG_ID_LOCACAO = :locacao And M.LIG_ID_IMOVEL = :imovel And M.LIG_ID_PROPRIETARIO = :proprietario
				And M.DECIMO = :decimo And M.TIPO_LANCAMENTO = :tl Limit 1`, { ...escopo, tl }))[0];
		const taxa = (await linha('X')) || {};
		const extra = await linha('E');
		const fatur = await linha('F');
		const aluguel = num(taxa.VALOR_ALUGUEL);
		const desconto = num(taxa.VALOR_DESCONTO);
		const valorTaxa = num(taxa.VALOR);
		const valorExtra = extra ? num(extra.VALOR) * (txt(extra.DEB_CRE) === 'D' ? -1 : 1) : 0;
		const valorFatur = fatur ? num(fatur.VALOR) : 0;
		const valorIR = acao === 'zerar' ? 0 : dec2(num(ir.VALOR) || num(ir.VALOR_ORIGINAL));
		const baseIR = acao === 'zerar' ? 0 : dec2(num(ir.BASE_CALCULO_IR) || num(ir.BASE_ORIGINAL));
		// Histórico do título, como o desktop
		let historico = `REF: ${int(taxa.COMPETENCIA)}/${String(int(taxa.EXERCICIO)).padStart(3, '0')} ${txt(taxa.IMOVEL)} PROP: ${txt(taxa.PROPRIETARIO)} ${txt(taxa.CNPJ)} ALU: ${moedaBr(aluguel)} `;
		if (desconto > 0) historico += `DESC: ${moedaBr(desconto)} `;
		if (valorTaxa > 0) historico += `TAXA: ${moedaBr(valorTaxa)} `;
		if (valorExtra !== 0) historico += `EXTRA: ${moedaBr(Math.abs(valorExtra))} `;
		if (valorFatur > 0) historico += `FATUR: ${moedaBr(valorFatur)} `;
		if (valorIR > 0) historico += `BASE IR: ${moedaBr(baseIR)} IR: ${moedaBr(valorIR)} `;
		historico += `Ordem: ${codigo}`;
		if (alvo.decimo === 'S') historico += ' DOBRADO';
		const novoValor = dec2(aluguel + valorExtra + valorFatur - valorIR - desconto);
		const [titulo] = await consultar(t, `Select VALOR, IFNULL(AGRUP_DESTINO, 0) AGRUP_DESTINO, TRIM(DOCUMENTO) DOCUMENTO From ${FIN()}.ct_receb Where CODIGO = :c`, { c: int(p.c) });
		const plano = {
			codigo, acao, ...alvo, titulo: int(p.c), documento: txt(titulo && titulo.DOCUMENTO), valor_antes: dec2(titulo && titulo.VALOR), valor_depois: novoValor,
			ir_antes: dec2(ir.VALOR), ir_depois: valorIR, historico,
		};
		if (simular) return { ...plano, simulado: true };

		await executar(t, `Update ${FIN()}.ct_receb Set VALOR = :valor, HISTORICO = :historico Where CODIGO = :c And IFNULL(VALOR_PAGO, 0) = 0`, { valor: novoValor, historico, c: int(p.c) });
		await executar(t, `Update mvto_locacoes Set OBSERVACAO = :historico Where ${ONDE}`, { ...escopo, historico });
		await executar(t, `Update mvto_locacoes Set VALOR = :valor Where ${ONDE} And TIPO_LANCAMENTO = 'P'`, { ...escopo, valor: novoValor });
		if (acao === 'zerar') {
			await executar(t, `Update mvto_locacoes Set VALOR_ORIGINAL = IF(VALOR > 0, VALOR, VALOR_ORIGINAL), BASE_ORIGINAL = IF(BASE_CALCULO_IR > 0, BASE_CALCULO_IR, BASE_ORIGINAL),
				VALOR = 0, BASE_CALCULO_IR = 0, EMPRESA_ASSUME = 'S' Where ID_CONTROLE = :id`, { id: int(ir.ID_CONTROLE) });
		} else {
			await executar(t, `Update mvto_locacoes Set VALOR = :ir, BASE_CALCULO_IR = :base, VALOR_ORIGINAL = 0, BASE_ORIGINAL = 0, EMPRESA_ASSUME = 'N' Where ID_CONTROLE = :id`,
				{ ir: valorIR, base: baseIR, id: int(ir.ID_CONTROLE) });
		}
		// Título agrupador (aluguel + 13º): soma dos títulos do grupo, como o desktop
		const grupo = int(titulo && titulo.AGRUP_DESTINO);
		if (grupo) {
			const filhos = await consultar(t, `Select VALOR, TRIM(HISTORICO) HISTORICO From ${FIN()}.ct_receb Where AGRUP_DESTINO = :grupo And IFNULL(VALOR_PAGO, 0) = 0`, { grupo });
			const soma = dec2(filhos.reduce((s, x) => s + num(x.VALOR), 0));
			if (soma) {
				await executar(t, `Update ${FIN()}.ct_receb Set VALOR = :soma, HISTORICO = :historico Where AGRUP_ORIGEM = :grupo And IFNULL(VALOR_PAGO, 0) = 0`,
					{ soma, historico: `${filhos.map((x) => txt(x.HISTORICO)).join(', ')}-Agrupamento`, grupo });
			}
		}
		await executar(t, `Insert into locacao_auditoria (LIG_ID_LOCACAO, LIG_ID_USUARIO, TIPO_REGISTRO, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
			Values (:locacao, :usuario, 'A', :mensagem, :data, :hora)`, {
			locacao: alvo.locacao, usuario: int(usuario), data: hoje(), hora: agoraHora(),
			mensagem: `Alteração do valor do Imposto de Renda: \nValor Líquido: ${moedaBr(novoValor)} Valor IR: ${moedaBr(valorIR)} Código ID do contas a receber: ${int(p.c)} \nHistorico anterior: ${txt(taxa.OBSERVACAO)}`,
		});
		return { ...plano, logs: [] };
	});
}

/* ---------------------------------------------------------------------------------------------------------------
 * Corrigir ligação desta ordem
 * ------------------------------------------------------------------------------------------------------------- */

/** Proprietário no documento do título (o 2º trecho entre barras, ex.: "I-064/941/13-60" → 941), como o desktop. */
function proprietarioDoDocumento(documento) {
	const partes = String(documento || '').split('/');
	const trecho = partes.length >= 3 ? partes[1].trim() : '';
	return /^\d+$/.test(trecho) ? int(trecho) : 0;
}

async function corrigirLigacao(id, { filtroFilial = '', simular = false } = {}) {
	return principal.transaction(async (t) => {
		const o = await travarOrdem(t, id, filtroFilial);
		const codigo = o.codigo;
		if (o.situacao !== 'F') throw new ErroOrdem('invalido', 'A correção das ligações é feita só em ordem faturada definitivamente.', { erros: ['Ordem não faturada.'] });
		// Títulos da ordem: os ligados a ela e os de histórico "Ordem: <n>" da mesma empresa (o desktop procurava o número em qualquer
		// parte do histórico, e pegava os de outras ordens com o número dentro)
		const titulos = await consultar(t, `Select R.CODIGO, TRIM(R.DOCUMENTO) DOCUMENTO, TRIM(IFNULL(R.HISTORICO, '')) HISTORICO From ${FIN()}.ct_receb R
			Where (R.AGRUP_ORIGEM = 0 Or R.AGRUP_ORIGEM IS NULL) And R.FILIAL = :filial
				And (R.HISTORICO REGEXP :padrao
					Or R.CODIGO IN (Select L.LIG_CODIGO_CT_RECEB From locacao_ct_receb L Where L.LIG_ID_ORDEM_LOCACAO = :codigo)
					Or R.CODIGO IN (Select M.LIG_CODIGO_CT_RECEB From mvto_locacoes M Where M.LIG_ID_ORDEM = :codigo))
			Order By R.CODIGO`, { filial: o.filial, codigo, padrao: `Ordem: ${codigo}([^0-9]|$)` });
		const mudancas = [];
		const logs = [];
		for (const r of titulos) {
			const cod = int(r.CODIGO);
			const doc = txt(r.DOCUMENTO);
			const prop = proprietarioDoDocumento(doc);
			const historico = txt(r.HISTORICO).slice(0, 200).replace(/[\\%_]/g, (c) => `\\${c}`);
			if (!historico) continue;
			// O desktop também exigia REPASSAR 'N' para o proprietário 1 e 'S' para os demais, o que deixava de fora os lançamentos
			// fora dessa regra (na Ingá, 169 lançamentos de ordens); com o proprietário do documento, basta ele
			const filtroProp = prop ? ' And M.LIG_ID_PROPRIETARIO = :prop' : " And M.REPASSAR = 'S'";
			const movs = await consultar(t, `Select M.ID_CONTROLE, M.PARCELA, M.LIG_ID_PROPRIETARIO, M.LIG_ID_IMOVEL, M.LIG_ID_LOCACAO, IFNULL(NULLIF(M.DECIMO, ''), 'N') DECIMO,
					IFNULL(M.LIG_ID_ORDEM_ADM, 0) LIG_ID_ORDEM_ADM
				From mvto_locacoes M Where M.LIG_ID_ORDEM = :codigo And M.OBSERVACAO LIKE :obs And M.TIPO_LANCAMENTO NOT IN ('X', 'IR', 'E')${filtroProp}`,
			{ codigo, obs: `%${historico}%`, prop });
			if (!movs.length) continue;
			for (const m of movs) {
				const x = { controle: int(m.ID_CONTROLE), locacao: int(m.LIG_ID_LOCACAO), imovel: int(m.LIG_ID_IMOVEL), prop: int(m.LIG_ID_PROPRIETARIO), parcela: int(m.PARCELA), decimo: txt(m.DECIMO) || 'N' };
				const ligs = await consultar(t, 'Select * From locacao_ct_receb Where LIG_CODIGO_CT_RECEB = :cod', { cod });
				if (!ligs.length) {
					mudancas.push({ titulo: cod, documento: doc, acao: 'ligação incluída', movimento: x.controle });
					if (!simular) {
						await executar(t, `Insert into locacao_ct_receb (LIG_ID_CONTROLE_PARCELA, LIG_CODIGO_CT_RECEB, LIG_ID_MVTO_LOCA, LIG_ID_ORDEM_LOCACAO, DECIMO, LIG_ID_PROPRIETARIO,
							LIG_ID_ORDEM_CONTRATO_ADM, LIG_ID_LOCACAO, LIG_ID_IMOVEL) Values (:parcela, :cod, :controle, :codigo, :decimo, :prop, :adm, :locacao, :imovel)`,
						{ ...x, cod, codigo, adm: int(m.LIG_ID_ORDEM_ADM) });
						await executar(t, 'Update mvto_locacoes Set LIG_CODIGO_CT_RECEB = :cod Where ID_CONTROLE = :controle', { cod, controle: x.controle });
					}
					logs.push(['5', `IMOBILIARIA, CORREÇÃO locacao_ct_receb INCLUÍDA. movimento: ${x.controle} Ordem locação: ${codigo} ct_receb: ${cod} documento: ${doc}`]);
					continue;
				}
				const l = ligs[0];
				if (int(l.LIG_ID_ORDEM_LOCACAO) === codigo) {
					if (int(l.LIG_ID_MVTO_LOCA) !== x.controle || !int(l.LIG_ID_LOCACAO) || !int(l.LIG_ID_IMOVEL)) {
						mudancas.push({ titulo: cod, documento: doc, acao: `movimento ${int(l.LIG_ID_MVTO_LOCA)} → ${x.controle}` });
						logs.push(['5', `IMOBILIARIA, CORREÇÃO locacao_ct_receb.LIG_ID_MVTO_LOCA. de: ${int(l.LIG_ID_MVTO_LOCA)} para: ${x.controle} Ordem locação: ${codigo} ct_receb: ${cod} documento: ${doc}`]);
						if (!simular) {
							await executar(t, `Update locacao_ct_receb Set LIG_ID_MVTO_LOCA = :controle, LIG_ID_LOCACAO = :locacao, LIG_ID_IMOVEL = :imovel, LIG_ID_CONTROLE_PARCELA = :parcela,
								DECIMO = :decimo Where ID_LIGACAO = :lig`, { ...x, lig: int(l.ID_LIGACAO) });
						}
					}
					if (int(l.LIG_ID_PROPRIETARIO) !== x.prop) {
						mudancas.push({ titulo: cod, documento: doc, acao: `proprietário ${int(l.LIG_ID_PROPRIETARIO)} → ${x.prop}` });
						logs.push(['5', `IMOBILIARIA, CORREÇÃO locacao_ct_receb.LIG_ID_PROPRIETARIO. de: ${int(l.LIG_ID_PROPRIETARIO)} para: ${x.prop} Ordem locação: ${codigo} ct_receb: ${cod} documento: ${doc}`]);
						if (!simular) {
							await executar(t, `Update locacao_ct_receb Set LIG_ID_PROPRIETARIO = :prop, LIG_ID_LOCACAO = :locacao, LIG_ID_IMOVEL = :imovel, LIG_ID_CONTROLE_PARCELA = :parcela,
								DECIMO = :decimo Where ID_LIGACAO = :lig`, { ...x, lig: int(l.ID_LIGACAO) });
						}
					}
					if (!simular && int(l.LIG_ID_MVTO_LOCA) === x.controle) {
						await executar(t, 'Update locacao_ct_receb Set LIG_ID_LOCACAO = :locacao, LIG_ID_IMOVEL = :imovel, DECIMO = :decimo Where ID_LIGACAO = :lig', { ...x, lig: int(l.ID_LIGACAO) });
					}
					if (!simular) await executar(t, 'Update mvto_locacoes Set LIG_CODIGO_CT_RECEB = :cod Where ID_CONTROLE = :controle', { cod, controle: x.controle });
				} else {
					mudancas.push({ titulo: cod, documento: doc, acao: `ligado à ordem ${int(l.LIG_ID_ORDEM_LOCACAO)} → ${codigo}` });
					logs.push(['5', `IMOBILIARIA, CORREÇÃO locacao_ct_receb.LIG_ID_MVTO_LOCA. de: ${int(l.LIG_ID_MVTO_LOCA)} para: ${x.controle} Ordem locação: ${codigo} ct_receb: ${cod} documento: ${doc}`]);
					if (!simular) {
						await executar(t, `Update locacao_ct_receb Set LIG_ID_MVTO_LOCA = :controle, LIG_ID_LOCACAO = :locacao, LIG_ID_IMOVEL = :imovel, LIG_ID_CONTROLE_PARCELA = :parcela,
							LIG_ID_ORDEM_LOCACAO = :codigo, DECIMO = :decimo Where LIG_CODIGO_CT_RECEB = :cod`, { ...x, codigo, cod });
					}
				}
			}
			// Repasse: o lançamento do repasse gerado por este título (mvto_contrato_adm) define a ordem de repasse da ligação e do movimento
			const ult = movs[movs.length - 1];
			const reps = await consultar(t, `Select ID_CONTROLE, IFNULL(LIG_ID_ORDEM_ADM, 0) ADM, LIG_ID_ORDEM_LOCACAO OL, DEFINITIVO From mvto_contrato_adm
				Where LIG_ID_PROPRIETARIO = :prop And LIG_ID_IMOVEL = :imovel And LIG_ID_LOCACAO = :locacao And LIG_CODIGO_CT_RECEB_GERADOR = :cod`,
			{ prop: int(ult.LIG_ID_PROPRIETARIO), imovel: int(ult.LIG_ID_IMOVEL), locacao: int(ult.LIG_ID_LOCACAO), cod });
			if (simular) continue;
			if (reps.length) {
				for (const a of reps) {
					const def = txt(a.DEFINITIVO) === 'S';
					if (a.OL === null || (!int(a.OL) && def)) await executar(t, 'Update mvto_contrato_adm Set LIG_ID_ORDEM_LOCACAO = :codigo Where ID_CONTROLE = :id', { codigo, id: int(a.ID_CONTROLE) });
					for (const m of movs) {
						if (!int(m.LIG_ID_ORDEM_ADM)) {
							await executar(t, 'Update mvto_locacoes Set LIG_ID_ORDEM_ADM = :adm, SITUACAO_REPASSE = :sit Where ID_CONTROLE = :id', { adm: int(a.ADM), sit: def ? 'F' : 'A', id: int(m.ID_CONTROLE) });
						}
					}
					await executar(t, 'Update locacao_ct_receb Set LIG_ID_ORDEM_CONTRATO_ADM = :adm, SITUACAO_REPASSE = :sit Where LIG_CODIGO_CT_RECEB = :cod', { adm: int(a.ADM), sit: def ? 'F' : 'A', cod });
				}
			} else {
				await executar(t, `Update locacao_ct_receb Set LIG_ID_ORDEM_CONTRATO_ADM = 0, LIG_ID_MVTO_REPASSE = 0, SITUACAO_REPASSE = 'A' Where LIG_CODIGO_CT_RECEB = :cod`, { cod });
			}
		}
		if (!simular) await executar(t, `Update mvto_locacoes Set LIG_ID_ORDEM_ADM = 0 Where LIG_ID_ORDEM = :codigo And SITUACAO_REPASSE = 'A' And LIG_ID_ORDEM_ADM > 0`, { codigo });
		logs.push(['5', `CORREÇÃO A PARTIR DO CT_RECEB: RECEBIMENTO COM MOVIMENTO, ORDEM: ${codigo}`]);
		return { codigo, titulos: titulos.length, mudancas, simulado: simular || undefined, logs: simular ? [] : logs };
	});
}

module.exports = { estornarOrdem, estornarIndividual, editarIrrf, corrigirLigacao, proprietarioDoDocumento, TIPOS };
