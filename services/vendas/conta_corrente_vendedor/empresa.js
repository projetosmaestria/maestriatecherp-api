const b = require('../../financeiro/baixa/banco');

/* Parâmetros da empresa (CCV_*) e tabelas de preço da conta corrente do vendedor, para o faturamento e a aprovação. */

const num = (v) => Number(v) || 0;
const sim = (v) => String(Buffer.isBuffer(v) ? v.toString('latin1') : v ?? '').trim().toUpperCase() === 'S';

/** Consulta de tabela que pode não existir na base (recurso novo do desktop): lista vazia. */
async function opcional(sql, p, t) {
	try {
		return await b.consultar(sql, p, t);
	} catch (e) {
		if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(((e && (e.original || e.parent)) || e || {}).code)) return [];
		throw e;
	}
}

/** Linha da empresa, com os parâmetros CCV_* (base antiga: sem as colunas). */
async function empresaDaNota(filial, t) {
	const [e] = await b.consultar(`SELECT * FROM ${b.PRI()}.empresas WHERE FILIAL = :filial`, { filial }, t);
	return e || {};
}
/** "Valores superiores" ou "Valores inferiores à tabela" ligam a conta corrente na empresa. */
const usaContaCorrente = (e) => sim(e.CCV_VALOR_SUPERIOR_TABELA) || sim(e.CCV_VALOR_INFERIOR_TABELA);

/** Tabelas de preço que entram no cálculo (null = todas). */
async function tabelasDaEmpresa(e, filial, t) {
	if (!sim(e.CCV_UTILIZAR_TABELAS_PRECO)) return null;
	const l = await opcional(`SELECT TABELA_PRECO_ID id FROM ${b.PRI()}.tabela_conta_corrente_vendedor WHERE EMPRESA_ID = :filial`, { filial }, t);
	return l.length ? new Set(l.map((x) => num(x.id))) : null; // lista vazia = todas, como o desktop
}

/** Alguma empresa liberada ao usuário usa a conta corrente (lista null = todas). A ação só aparece nas telas com ela ligada. */
async function ligada(liberadas = null) {
	if (Array.isArray(liberadas) && !liberadas.length) return false;
	const l = await opcional(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE (CCV_VALOR_SUPERIOR_TABELA = 'S' OR CCV_VALOR_INFERIOR_TABELA = 'S')
		${liberadas ? 'AND FILIAL IN (:liberadas)' : ''} LIMIT 1`, { liberadas });
	return l.length > 0;
}

module.exports = { opcional, empresaDaNota, usaContaCorrente, tabelasDaEmpresa, ligada, sim };
