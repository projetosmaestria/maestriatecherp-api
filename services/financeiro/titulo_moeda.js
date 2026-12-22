const b = require('./baixa/banco');

/*
 * Atualização monetária de título em moeda estrangeira (SAX desktop: uFrmAtualizaTituloUnidadeMonetaria.pas, aberto por
 * Recebimentos 102.32 e Pagamentos 143.08): o valor em reais é refeito pelo valor na moeda (VALOR_MOEDA_CONVERTIDO) ×
 * a cotação. A cotação sugerida é a última cadastrada (indice_moeda); o usuário pode digitar outra.
 * A diferença só vai para a conta quando a opção é marcada (o desktop lançava mesmo desmarcada).
 * Regras puras e leitura; quem grava, na mesma transação, é controllers/financeiro/titulos_correcao.js.
 */

const n = (v) => Number(v) || 0;
const LIMITE_VALOR = 99999999.99; // VALOR decimal(10,2)
const LIMITE_COTACAO = 999.9999; // indice_moeda decimal(7,4)
const TABELA = { R: 'ct_receb', P: 'ct_pagar' };

/** Número da tela: aceita 5.42, "5,42" e "1.234,56". NaN quando inválido. */
function lerNumero(v) {
	if (typeof v === 'number') return v;
	const s = String(v ?? '').trim();
	if (!/^\d[\d.]*(,\d+)?$/.test(s)) return NaN;
	return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
}

/** Moeda do título com a última cotação cadastrada; null quando o título não tem moeda. */
async function lerMoeda(t, tipo, codigo, { travar = false } = {}) {
	const [m] = await b.consultar(`SELECT T.VALOR AS valor, T.MOEDA_ID AS moeda, T.indice_moeda AS cotacao, T.VALOR_MOEDA_CONVERTIDO AS convertido, TRIM(M.DESCRICAO) AS nome, TRIM(M.SIMBOLO) AS simbolo
		FROM ${b.FIN()}.${TABELA[tipo]} T LEFT JOIN ${b.PRI()}.moedas M ON M.ID = T.MOEDA_ID WHERE T.CODIGO = :codigo${travar ? ' FOR UPDATE' : ''}`, { codigo: n(codigo) }, t);
	if (!m || !(n(m.moeda) > 0)) return null;
	const [c] = await b.consultar(`SELECT VALOR AS valor, DATE_FORMAT(DATAHORA, '%Y-%m-%d %H:%i') AS data FROM ${b.PRI()}.indice_moeda WHERE ID_MOEDA = :moeda AND VALOR > 0 ORDER BY DATAHORA DESC, ID DESC LIMIT 1`,
		{ moeda: n(m.moeda) }, t);
	return {
		codigo: n(m.moeda), nome: m.nome || `Moeda ${m.moeda}`, simbolo: m.simbolo || '', valor: b.r2(m.valor), convertido: n(m.convertido),
		cotacao_titulo: n(m.cotacao) || null, cotacao_atual: c ? { valor: n(c.valor), data: c.data } : null,
	};
}

/** Valor novo pela cotação (puro): { valor, diferenca } ou { erro }. */
function calcular({ valor, convertido }, cotacao) {
	const c = lerNumero(cotacao);
	if (!(c > 0) || c > LIMITE_COTACAO) return { erro: 'Informe uma cotação maior que zero e até 999,9999.' };
	const novo = b.r2(n(convertido) * c);
	if (!(novo > 0) || novo > LIMITE_VALOR) return { erro: 'Com essa cotação o valor do título fica fora do permitido. Confira a cotação.' };
	return { cotacao: Math.round(c * 10000) / 10000, valor: novo, diferenca: b.r2(novo - b.r2(valor)) };
}

/**
 * Lançamento da diferença, como o desktop: a receber que diminui e a pagar que aumenta saem da conta (débito); o contrário
 * entra (crédito).
 */
const tipoLancamento = (tipo, diferenca) => ((tipo === 'R' ? diferenca < 0 : diferenca > 0) ? 'D' : 'C');

async function gravar(t, tipo, codigo, { valor, cotacao }) {
	await b.executar(`UPDATE ${b.FIN()}.${TABELA[tipo]} SET VALOR = :valor, indice_moeda = :cotacao WHERE CODIGO = :codigo`, { valor, cotacao, codigo: n(codigo) }, t);
}

module.exports = { lerNumero, lerMoeda, calcular, tipoLancamento, gravar };
