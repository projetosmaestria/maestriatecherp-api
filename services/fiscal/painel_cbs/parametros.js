const b = require('../dfe/banco');
const { PRI, estrutura } = require('./estrutura');
const regras = require('./regras');

/*
 * Parâmetros da empresa dos alertas da CBS (Empresas > Parâmetros da empresa > Contábil: alertas da CBS, catálogo em
 * utils/parametros_catalogo.js, assunto alertas_cbs), gravados em empresa_parametros:
 *   cbs_alerta_dias_credito_travado  dias em "Aguardando o fornecedor" para o crédito contar como travado (padrão 30)
 *   cbs_alerta_dia_fechamento        dia do mês do aviso de fechamento do período anterior (padrão 10)
 * Sem o script (ou sem a linha da empresa), valem os padrões.
 */

/** Map(filial → { dias_credito_travado, dia_fechamento }) das filiais pedidas. */
async function ler(filiais) {
	const lista = [...new Set((filiais || []).map(Number).filter((n) => Number.isInteger(n)))];
	const mapa = new Map(lista.map((f) => [f, { ...regras.PADROES }]));
	if (!lista.length || !(await estrutura()).parametros) return mapa;
	const linhas = await b.consultar(`SELECT empresa_id f, cbs_alerta_dias_credito_travado dias, cbs_alerta_dia_fechamento dia FROM ${PRI}.empresa_parametros WHERE empresa_id IN (:lista)`, { lista });
	for (const l of linhas) {
		mapa.set(Number(l.f), { dias_credito_travado: regras.parametro('dias_credito_travado', l.dias), dia_fechamento: regras.parametro('dia_fechamento', l.dia) });
	}
	return mapa;
}

module.exports = { ler };
