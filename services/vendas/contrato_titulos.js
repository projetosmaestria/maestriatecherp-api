const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Títulos a receber (ct_receb) gerados pelas parcelas de um contrato de venda (par_orca), como o "Aprovar" da consulta
 * de contratos do SAX desktop (VENDAS/forms_consulta/u_consultacontrato.pas gerarParcelas:511-760).
 *
 * Serviço único dos títulos do contrato no SAX Web: aprovação, renovação e cancelamento passam por aqui. Não mexe nos
 * outros pontos que incluem títulos (contas a receber, agrupamento, links de pagamento).
 *
 *   gerar(codigo, opcoes, transaction)      inclui um título para cada parcela SEM título (trava contra repetidos: a
 *                                           parcela que já tem ct_receb.PARCELA_ID não gera outro)
 *   listar(codigo)                          parcelas com a situação do título (sem título, aberto, vencido, parcial, baixado)
 *   abertos(codigo, transaction)            títulos sem nada pago (os que o cancelamento apaga) e os que impedem
 *   excluirAbertos(ids, transaction)        apaga os títulos em aberto informados
 *
 * Colunas como o desktop: DOCUMENTO 000000123/01-12, HISTORICO "Contrato..: 123", PARCELA_ID, RESPONSAVEL_FINANCEIRO_ID,
 * TIPO_EQUIFAX da empresa, COMPETENCIA MM/AAAA do vencimento, vendedor, projeto e atividade do contrato.
 * Diferenças aprovadas:
 *   - o desktop só gerava parcelas ligadas a condições de parcelamento por item (condicoes_orcamento); no SAX Web cada
 *     parcela de par_orca gera o seu título, com ou sem condição;
 *   - plano financeiro (CENTRO_CUSTO do título) e centro de custo (DEPART): os da condição da parcela, como o desktop
 *     (contrato pedagógico); sem condição, o plano escolhido ao aprovar/autorizar e o centro do contrato (cad_orca.DEPART);
 *   - parcela ligada a mais de um item gera um título só (o desktop repetia quando os itens tinham condições diferentes);
 *   - cliente do título: o cliente financeiro do contrato (CLIENTE_FINANC) quando informado; senão o cliente
 *     (o desktop gravava sempre o cliente — confirmar com a análise das bases);
 *   - COD_CAIXA fica 0 (título nasce em aberto; a baixa é do serviço único de baixa).
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => `${P()}_financeiro`;
const PRI = () => `${P()}_principal`;
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });

const pad = (n, t) => String(Math.max(Number(n) || 0, 0)).padStart(t, '0');
const numero = (v) => Number(v) || 0;
const dataIso = (d) => {
	if (!d) return null;
	const t = d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
	return t > '1900-01-01' ? t : null;
};

/** Documento do título: 000000123/01-12 (FormatFloat do desktop). */
function documento(contrato, parcela, total) {
	return `${pad(contrato, 9)}/${pad(parcela, 2)}-${pad(total, 2)}`;
}

/** Competência MM/AAAA do vencimento. */
function competencia(vencimento) {
	const v = String(vencimento).slice(0, 10);
	return `${v.slice(5, 7)}/${v.slice(0, 4)}`;
}

function hoje() {
	const d = new Date();
	return `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`;
}

/** Parcelas do contrato com o título ligado (um por parcela; o mais recente se houver mais de um). */
async function parcelasComTitulo(codigo, transaction) {
	return consultar(`
		SELECT p.CODIGO parcela_id, p.PARCELA parcela, p.VALOR valor, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') vencimento, p.TIPO_RECEB tipo_receb,
		       p.FATURADO faturado, p.VALORDESCONTOPONTUALIDADE desconto_pontualidade, p.CARENCIADESCONTOPONTUALIDADE carencia_pontualidade,
		       t.CODIGO titulo, t.DOCUMENTO documento, t.VALOR valor_titulo, t.VALOR_PAGO valor_pago, DATE_FORMAT(t.DATA_PGTO, '%Y-%m-%d') data_pagamento, -- baixas-somente-leitura
		       DATE_FORMAT(t.VENCIMENTO, '%Y-%m-%d') vencimento_titulo, t.EM_REMESSA em_remessa, t.AGRUP_DESTINO agrupado
		  FROM ${PRI()}.par_orca p
		  LEFT JOIN ${FIN()}.ct_receb t ON t.CODIGO = (SELECT MAX(x.CODIGO) FROM ${FIN()}.ct_receb x WHERE x.PARCELA_ID = p.CODIGO)
		 WHERE p.ORCAMENTO = :codigo
		 ORDER BY p.PARCELA, p.VENCIMENTO`, { codigo }, transaction);
}

/**
 * Condição de parcelamento de cada parcela do contrato pedagógico (Map parcela_id -> { plano, centro, tipo }), pelas
 * tabelas em que o desktop liga a parcela gerada ao item. Vazio no contrato sem condições (o do SAX Web).
 */
async function condicoesDasParcelas(codigo, transaction) {
	const ligacao = (tabela, item, chave) => `
		SELECT l.CODIGO_PARCELA_GERADA parcela_id, c.PLANO_FINANCEIRO_ID plano, c.CENTRO_DE_CUSTO_ID centro, c.TIPO_CONDICAO_ID tipo, c.CODIGO condicao
		  FROM ${PRI()}.condicoes_orcamento c
		  JOIN ${PRI()}.${item} i ON i.CONDICOES_ORCAMENTO = c.CODIGO
		  JOIN ${PRI()}.${tabela} l ON l.${chave} = i.CODIGO
		 WHERE c.ORCAMENTO = :codigo AND l.CODIGO_PARCELA_GERADA > 0`;
	const linhas = await consultar(`
		SELECT DISTINCT x.parcela_id, x.plano, x.centro, x.tipo, x.condicao FROM (
			${ligacao('parcela_servico_condicoes_orca', 'servico_condicoes_orcamento', 'SERVICO_CONDICOES_ORCA')}
			UNION ALL
			${ligacao('parcela_produto_condicoes_orca', 'produto_condicoes_orcamento', 'PRODUTO_CONDICOES_ORCA')}
		) x ORDER BY x.condicao`, { codigo }, transaction);
	const mapa = new Map();
	for (const l of linhas) if (!mapa.has(Number(l.parcela_id))) mapa.set(Number(l.parcela_id), { plano: numero(l.plano), centro: numero(l.centro), tipo: numero(l.tipo) });
	return mapa;
}

/**
 * Número e total de cada parcela (Map parcela_id -> { numero, total }). Sem condições: o número da própria parcela. Com
 * condições (cada uma recomeça em 1): pela ordem de vencimento; a parcela única de um tipo (ex.: matrícula) é 01-01 e fica
 * fora da contagem das outras, como o desktop. Com mais de uma parcela única o desktop repetia o documento 01-01: aqui
 * todas entram na sequência, para cada título ter o seu número.
 */
function numeracao(parcelas, condicoes) {
	const mapa = new Map();
	if (!condicoes.size) {
		parcelas.forEach((p) => mapa.set(numero(p.parcela_id), { numero: numero(p.parcela), total: parcelas.length }));
		return mapa;
	}
	const tipo = (p) => (condicoes.get(numero(p.parcela_id)) || { tipo: 0 }).tipo;
	const porTipo = new Map();
	parcelas.forEach((p) => porTipo.set(tipo(p), (porTipo.get(tipo(p)) || 0) + 1));
	const unicas = [...porTipo.values()].filter((q) => q === 1).length;
	const separa = unicas === 1 && parcelas.length > 1;
	const ordem = [...parcelas].sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)) || tipo(a) - tipo(b) || numero(a.parcela) - numero(b.parcela));
	const total = parcelas.length - (separa ? 1 : 0);
	let n = 0;
	for (const p of ordem) {
		if (separa && porTipo.get(tipo(p)) === 1) mapa.set(numero(p.parcela_id), { numero: 1, total: 1 });
		else mapa.set(numero(p.parcela_id), { numero: ++n, total });
	}
	return mapa;
}

/** Situação do título para a tela. */
function situacaoTitulo(l, dia = hoje()) {
	if (!l.titulo) return 'sem_titulo';
	const pago = numero(l.valor_pago);
	if (pago > 0 && pago + 0.005 >= numero(l.valor_titulo)) return 'baixado';
	if (pago > 0) return 'parcial';
	return dataIso(l.vencimento_titulo) && l.vencimento_titulo < dia ? 'vencido' : 'aberto';
}

/** Lista para a prévia, o formulário e a impressão. */
async function listar(codigo, transaction) {
	const dia = hoje();
	return (await parcelasComTitulo(codigo, transaction)).map((l) => ({
		parcela: Number(l.parcela), vencimento: l.vencimento, valor: numero(l.valor), tipo_receb: Number(l.tipo_receb) || 0,
		titulo: l.titulo ? Number(l.titulo) : null, documento: l.documento || null, valor_pago: numero(l.valor_pago),
		data_pagamento: dataIso(l.data_pagamento), situacao_titulo: situacaoTitulo(l, dia),
	}));
}

/**
 * Gera os títulos das parcelas sem título. opcoes: { plano (plano financeiro das parcelas sem condição), usuario }.
 * Devolve { gerados: [{ codigo, documento, parcela, valor, vencimento }], jaTinham }.
 */
async function gerar(codigo, opcoes, transaction) {
	const [c] = await consultar(`
		SELECT c.CODIGO codigo, c.FILIAL filial, c.CLIENTE cliente, c.CLIENTE_FINANC cliente_financ, c.VENDEDOR vendedor, c.DEPART depart,
		       c.CODIGO_RESPONSAVEL_FINANCEIRO responsavel, c.ID_PROJETO projeto, c.ID_ATIVIDADE atividade, e.TIPO_EQUIFAX equifax
		  FROM ${PRI()}.cad_orca c LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL
		 WHERE c.CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
	if (!c) throw new Error(`Contrato ${codigo} não encontrado.`);
	const parcelas = await parcelasComTitulo(codigo, transaction);
	const condicoes = await condicoesDasParcelas(codigo, transaction);
	const numeros = numeracao(parcelas, condicoes);
	const total = parcelas.length;
	const gerados = [];
	const dia = hoje();
	for (const p of parcelas) {
		if (p.titulo) continue;
		const cond = condicoes.get(numero(p.parcela_id)) || { plano: 0, centro: 0, tipo: 0 };
		const num = numeros.get(numero(p.parcela_id));
		const doc = documento(codigo, num.numero, num.total);
		const valores = {
			FILIAL: numero(c.filial), DOCUMENTO: doc, CLIENTE: numero(c.cliente_financ) > 0 ? numero(c.cliente_financ) : numero(c.cliente),
			VALOR: numero(p.valor), VENCIMENTO: p.vencimento, TIPO_EQUIFAX: ['0', '1', '2'].includes(String(c.equifax)) ? String(c.equifax) : '0',
			HISTORICO: `Contrato..: ${codigo}`, CENTRO_CUSTO: cond.plano || numero(opcoes && opcoes.plano), DEPART: cond.centro || numero(c.depart), SERIE: 0,
			TIPO_RECEBIMENTO: numero(p.tipo_receb), IMPRESSO: 'N', EM_REMESSA: 'N', PARCIAL: 'N', VENDEDOR: numero(c.vendedor) || null,
			DATA_LANCAMENTO: dia, DESCONTO: 0, CHAVE_MVTO: 0, PARCELA: num.numero, NUM_BLOQUETO: '', SITUACAO: '',
			COMPETENCIA: competencia(p.vencimento), AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0, OBS_PERDIDO: '',
			VALORDESCONTOPONTUALIDADE: p.desconto_pontualidade, CARENCIADESCONTOPONTUALIDADE: p.carencia_pontualidade,
			...(cond.tipo ? { TIPO_CONDICAO_PARCELA_ID: cond.tipo } : {}),
			PARCELA_ID: numero(p.parcela_id), RESPONSAVEL_FINANCEIRO_ID: numero(c.responsavel) > 0 ? numero(c.responsavel) : null,
			ID_PROJETO: numero(c.projeto) > 0 ? numero(c.projeto) : null, ID_ATIVIDADE: numero(c.atividade) > 0 ? numero(c.atividade) : null,
		};
		const cols = Object.keys(valores);
		// O título nasce em aberto (VALOR_PAGO, DATA_PGTO e COD_CAIXA ficam com o padrão do banco)
		const [id] = await db_principal.query(
			`INSERT INTO ${FIN()}.ct_receb (${cols.map((x) => `\`${x}\``).join(', ')}) VALUES (${cols.map((x) => `:${x}`).join(', ')})`,
			{ replacements: valores, transaction, type: QueryTypes.INSERT });
		gerados.push({ codigo: id, documento: doc, parcela: num.numero, valor: numero(p.valor), vencimento: p.vencimento });
	}
	return { gerados, jaTinham: total - gerados.length, parcelas: total };
}

/**
 * Títulos do contrato sem nada pago (os que o cancelamento e a exclusão apagam) e os que impedem: título baixado ou
 * parcial fica (não é apagado); título em remessa, agrupado ou com boleto registrado impede (409).
 *
 * Boleto registrado: o que foi registrado no banco pela API de cobrança (ct_receb.DATA_REGISTRO_BOLETO_API preenchida)
 * e ainda não teve a baixa comunicada ao banco (BAIXADO_API <> 'S'). Ao excluir um título assim, o SAX desktop
 * pergunta se baixa o boleto no banco e chama a API do banco (u_consultaReceber.pas btnExcluirClick, baixarBoletoAPI);
 * o SAX Web não fala com o banco, então impede, e o caminho é baixar o boleto pelo desktop antes. Título em remessa
 * (EM_REMESSA = 'S') já foi mandado ao banco no arquivo de cobrança e também impede.
 */
async function abertos(codigo, transaction) {
	const linhas = await consultar(`
		SELECT t.CODIGO codigo, TRIM(t.DOCUMENTO) documento, t.VALOR valor, t.VALOR_PAGO pago, t.EM_REMESSA remessa, -- baixas-somente-leitura
		       t.AGRUP_DESTINO agrupado, t.AGRUP_ORIGEM agrupou, NULLIF(TRIM(COALESCE(t.NUM_BLOQUETO, '')), '') boleto,
		       IF(t.DATA_REGISTRO_BOLETO_API > '1900-01-01' AND IFNULL(t.BAIXADO_API, 'N') <> 'S', 1, 0) boleto_registrado,
		       DATE_FORMAT(t.VENCIMENTO, '%Y-%m-%d') vencimento, DATE_FORMAT(t.DATA_PGTO, '%Y-%m-%d') pagamento
		  FROM ${FIN()}.ct_receb t JOIN ${PRI()}.par_orca p ON p.CODIGO = t.PARCELA_ID
		 WHERE p.ORCAMENTO = :codigo`, { codigo }, transaction);
	const emAberto = [];
	const baixados = [];
	const impedem = [];
	for (const t of linhas) {
		const pago = numero(t.pago) > 0 || (dataIso(t.pagamento) !== null);
		if (pago) { baixados.push(t); continue; }
		if (t.remessa === 'S') impedem.push({ ...t, motivo: 'está em remessa de cobrança no banco' });
		else if (numero(t.boleto_registrado) > 0) impedem.push({ ...t, motivo: 'tem boleto registrado no banco (baixe o boleto pelo MaestriaTech desktop, que comunica a baixa ao banco)' });
		else if (numero(t.agrupado) > 0 || numero(t.agrupou) > 0) impedem.push({ ...t, motivo: 'faz parte de um agrupamento de títulos' });
		else emAberto.push(t);
	}
	return { emAberto, baixados, impedem };
}

/** Lista dos títulos que impedem, para a mensagem 409 (um por linha). */
function textoImpedem(impedem) {
	return impedem.map((x) => `título ${x.documento} ${x.motivo}`).join('<br>• ');
}

async function excluirAbertos(ids, transaction) {
	if (!ids.length) return 0;
	await executar(`DELETE FROM ${FIN()}.ct_receb WHERE CODIGO IN (:ids) AND NOT (VALOR_PAGO > 0)`, { ids }, transaction); // baixas-somente-leitura
	return ids.length;
}

/** Inclui um título avulso do contrato (multa do cancelamento): documento C000000123/01-01, sem PARCELA_ID, como o desktop. */
async function incluirAvulso(t, transaction) {
	const valores = {
		FILIAL: numero(t.filial), DOCUMENTO: t.documento, CLIENTE: numero(t.cliente), VALOR: numero(t.valor), VENCIMENTO: t.vencimento,
		TIPO_EQUIFAX: '0', HISTORICO: t.historico, CENTRO_CUSTO: numero(t.plano), DEPART: numero(t.depart), SERIE: 0,
		TIPO_RECEBIMENTO: numero(t.tipo_receb), IMPRESSO: 'N', EM_REMESSA: 'N', PARCIAL: 'N', VENDEDOR: numero(t.vendedor) || null,
		DATA_LANCAMENTO: hoje(), DESCONTO: 0, CHAVE_MVTO: 0, PARCELA: numero(t.parcela) || 1, NUM_BLOQUETO: '', SITUACAO: '',
		COMPETENCIA: competencia(t.vencimento), AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0, OBS_PERDIDO: '',
	};
	const cols = Object.keys(valores);
	const [id] = await db_principal.query(
		`INSERT INTO ${FIN()}.ct_receb (${cols.map((x) => `\`${x}\``).join(', ')}) VALUES (${cols.map((x) => `:${x}`).join(', ')})`,
		{ replacements: valores, transaction, type: QueryTypes.INSERT });
	return id;
}

module.exports = { gerar, condicoesDasParcelas, numeracao, listar, abertos, textoImpedem, excluirAbertos, incluirAvulso, documento, competencia, situacaoTitulo, parcelasComTitulo };
