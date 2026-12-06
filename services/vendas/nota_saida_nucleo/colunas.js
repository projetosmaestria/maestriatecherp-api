const b = require('../../financeiro/baixa/banco');

/*
 * Colunas que cada tabela tem neste banco (nem todo cliente tem todas), com cache por banco + tabela, e o INSERT que
 * só grava as colunas existentes. Usado pelas gravações das notas de saída (faturar pedido e nota manual).
 */

let cache = new Map();

/** Colunas da tabela (Set com os nomes como o banco devolve). `banco` é a função do nome do banco (b.PRI, b.FIN...). */
async function colunas(banco, tabela, t = null) {
	const chave = `${banco()}.${tabela}`;
	if (!cache.has(chave)) {
		const l = await b.consultar(`SHOW COLUMNS FROM ${banco()}.${tabela}`, {}, t);
		cache.set(chave, new Set(l.map((c) => c.Field)));
	}
	return cache.get(chave);
}

function limparCache() { cache = new Map(); }

/** INSERT só com as colunas que a tabela tem (valores undefined ficam de fora). Devolve o código gerado. */
async function inserir(t, banco, tabela, valores) {
	const cols = await colunas(banco, tabela, t);
	const v = Object.fromEntries(Object.entries(valores).filter(([k, x]) => cols.has(k) && x !== undefined));
	const nomes = Object.keys(v);
	return b.inserir(`INSERT INTO ${banco()}.${tabela} (${nomes.join(', ')}) VALUES (${nomes.map((k) => `:${k}`).join(', ')})`, v, t);
}

/** UPDATE só com as colunas que a tabela tem. `onde`: { COLUNA: valor } (uma coluna). */
async function atualizar(t, banco, tabela, valores, onde) {
	const cols = await colunas(banco, tabela, t);
	const sets = Object.keys(valores).filter((k) => cols.has(k) && valores[k] !== undefined);
	if (!sets.length) return 0;
	const [chave] = Object.keys(onde);
	return b.executar(`UPDATE ${banco()}.${tabela} SET ${sets.map((k) => `${k} = :${k}`).join(', ')} WHERE ${chave} = :__onde`,
		{ ...Object.fromEntries(sets.map((k) => [k, valores[k]])), __onde: onde[chave] }, t);
}

module.exports = { colunas, limparCache, inserir, atualizar };
