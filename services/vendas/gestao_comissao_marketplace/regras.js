const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { texto, inteiro, dataIso, valorReais, r2 } = require('../../../utils/valores');
const t = require('./tabelas');

/*
 * Regras puras do Gerenciador de Comissão Marketplace: filtros e condições da lista (btnFiltrarClick do desktop, com
 * SQL parametrizado), origem do lançamento, o que pode ser alterado/excluído, a conferência do lançamento manual
 * (btnCadGravarClick) e os filtros do recálculo.
 */

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes);
const escolha = (v, opcoes) => (Object.prototype.hasOwnProperty.call(opcoes, texto(v)) ? texto(v) : '');
const diasEntre = (de, ate) => Math.round((new Date(`${ate}T00:00:00Z`) - new Date(`${de}T00:00:00Z`)) / 86400000);

/**
 * Filtros normalizados. empresa: '' todas, 'sem' = pedido sem empresa (o "(QUALQUER/SEM EMPRESA)" do desktop) ou o
 * código. Cada período (cadastro, pedido, liberacao, pagamento, cancelamento) tem de/ate.
 */
function normalizarFiltros(q = {}) {
	const empresa = texto(q.empresa) === 'sem' ? 'sem' : inteiro(q.empresa);
	const f = {
		empresa, pedido: texto(q.pedido).slice(0, 30), vendedor: inteiro(q.vendedor), tipo: escolha(q.tipo, t.TIPOS), api: escolha(q.api, t.APIS),
		origem: escolha(q.origem, t.ORIGENS), periodos: {},
	};
	const problemas = [];
	for (const [chave, p] of Object.entries(t.PERIODOS)) {
		const de = dataIso(q[`${chave}_de`]);
		const ate = dataIso(q[`${chave}_ate`]);
		if (de && ate && de > ate) problemas.push(`${p.rotulo}: a data inicial é depois da final.`);
		if (de || ate) f.periodos[chave] = { de, ate };
	}
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return f;
}

/** Origem do lançamento pela forma do tipo de lançamento (sem tipo = calculado pela regra). */
function origem(l) {
	if (!Number(l.tipo_lancamento)) return 'regra';
	return String(l.forma_lancamento || '').trim() === 'MANUAL' ? 'manual' : 'conciliacao';
}
const ORIGEM_SQL = "(CASE WHEN COALESCE(cm.TIPO_LANCAMENTO_ID, 0) = 0 THEN 'regra' WHEN TRIM(tp.FORMA_LANCAMENTO) = 'MANUAL' THEN 'manual' ELSE 'conciliacao' END)";

/**
 * Por que o lançamento não pode ser alterado ou excluído ('' = pode). Como o desktop, só o manual; a mais: o manual que
 * a conciliação já usou também não (a conciliação perderia o vínculo).
 */
function bloqueio(l) {
	if (origem(l) !== 'manual') return 'Só os lançamentos manuais podem ser alterados ou excluídos. Os calculados pela regra mudam pelo recálculo e os da conciliação, na conciliação.';
	if (Number(l.conciliacao) > 0 || l.identificado_conciliacao === 'S') return 'Este lançamento manual já foi usado na conciliação financeira do marketplace e não pode mais ser alterado ou excluído.';
	return '';
}

/** WHERE da lista (aliases cm = comissao_marketplace, co = cad_orca, tp = tipo_lancamento_comis_marketplace). */
function condicoes(f, { filiais = '' } = {}) {
	const sql = ['cm.ID > 0'];
	const params = {};
	if (f.empresa === 'sem') sql.push('COALESCE(co.FILIAL, 0) = 0');
	else if (f.empresa) { sql.push('co.FILIAL = :empresa'); params.empresa = f.empresa; }
	if (f.pedido) {
		sql.push('(cm.PEDIDO_ID = :pedido_num OR co.ID_INTERNA = :pedido)');
		params.pedido = f.pedido;
		params.pedido_num = /^\d{1,10}$/.test(f.pedido) ? Number(f.pedido) : -1;
	}
	if (f.vendedor) { sql.push('cm.VENDEDOR_MARKETPLACE_ID = :vendedor'); params.vendedor = f.vendedor; }
	if (f.tipo) { sql.push('cm.TIPO = :tipo'); params.tipo = f.tipo; }
	if (f.api) { sql.push('cm.API_INTEGRACAO = :api'); params.api = f.api; }
	if (f.origem) { sql.push(`${ORIGEM_SQL} = :origem`); params.origem = f.origem; }
	for (const [chave, { de, ate }] of Object.entries(f.periodos)) {
		const col = t.PERIODOS[chave].coluna;
		if (de) { sql.push(`${col} >= :${chave}_de`); params[`${chave}_de`] = `${de} 00:00:00`; }
		if (ate) { sql.push(`${col} <= :${chave}_ate`); params[`${chave}_ate`] = `${ate} 23:59:59`; }
	}
	// A comissão sempre tem pedido (chave estrangeira): vale a empresa do pedido liberada ao usuário
	return { sql: sql.join(' AND ') + filiais, params };
}

/**
 * Lançamento manual conferido (btnCadGravarClick do desktop): pedido, tipo de lançamento manual ativo, parcela,
 * valor diferente de zero e a data. tipoLancamento = o tipo lido do banco (ou null). Lança 422 com os problemas.
 */
function normalizarManual(d = {}, tipoLancamento = null) {
	const problemas = [];
	const pedido = inteiro(d.pedido);
	if (!pedido) problemas.push('Informe o pedido.');
	if (!inteiro(d.tipo_lancamento)) problemas.push('Escolha o tipo de lançamento.');
	else if (!tipoLancamento) problemas.push('Tipo de lançamento não encontrado.');
	else if (!tipoLancamento.ativo || tipoLancamento.forma !== 'MANUAL') problemas.push('O tipo de lançamento precisa ser manual e estar ativo.');
	else if (!t.TIPOS[tipoLancamento.tipo_comissao]) problemas.push(`O tipo de comissão "${tipoLancamento.tipo_comissao}" do tipo de lançamento não é aceito pelas comissões.`);
	const parcela = Number(d.parcela);
	if (!Number.isInteger(parcela) || parcela < 1 || parcela > 999) problemas.push('Informe a parcela (de 1 a 999).');
	const valor = valorReais(d.valor);
	if (!Number.isFinite(valor) || r2(valor) === 0) problemas.push('Informe o valor.');
	else if (Math.abs(valor) > 9999999999999) problemas.push('Valor muito alto.');
	const data = dataIso(d.data);
	if (!data) problemas.push('Informe a data do lançamento.');
	const api = escolha(d.api, t.APIS);
	if (!api) problemas.push('Escolha a API de integração.');
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return {
		PEDIDO_ID: pedido, TIPO_LANCAMENTO_ID: inteiro(d.tipo_lancamento), TIPO: tipoLancamento.tipo_comissao, API_INTEGRACAO: api,
		PARCELA: parcela, VALOR_BASE_CALCULO: r2(valor), VALOR_COMISSAO: r2(valor), data,
	};
}

/** Filtros do recálculo: período do pedido (obrigatório, até MAXIMO_DIAS), empresa, pedido e vendedor. */
function normalizarRecalculo(q = {}) {
	const f = { de: dataIso(q.de), ate: dataIso(q.ate), empresa: inteiro(q.empresa), pedido: texto(q.pedido).slice(0, 30), vendedor: inteiro(q.vendedor) };
	const problemas = [];
	if (!f.de || !f.ate) problemas.push('Informe o período de cadastro dos pedidos.');
	else if (f.de > f.ate) problemas.push('A data inicial é depois da final.');
	else if (diasEntre(f.de, f.ate) > t.MAXIMO_DIAS_RECALCULO) problemas.push(`Escolha um período de até ${t.MAXIMO_DIAS_RECALCULO} dias.`);
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return f;
}

module.exports = { erro, normalizarFiltros, origem, ORIGEM_SQL, bloqueio, condicoes, normalizarManual, normalizarRecalculo };
