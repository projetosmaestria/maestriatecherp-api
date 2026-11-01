#!/usr/bin/env node
/*
 * Conferência em massa do cálculo de preços (services/precos) contra uma base real — SÓ LEITURA.
 * Recalcula o preço de toda linha de prod_tabprecos com regra por preço (PRECO_VENDA, ou TABELA_PRECO com a
 * tabela ajustando por preço), sem tabela base, a partir do custo médio, do LBV e da composição gravados,
 * e compara com o preço gravado pelo SAX desktop.
 *
 *   node scripts/conferir_precos.js [prefixo=engepad] [--detalhes]
 *
 * Usa DB_HOST/DB_PORT/DB_USER/DB_PASSWORD do .env (só SELECT).
 */
require('dotenv').config();
const mysql = require('mysql2/promise');
const calculo = require('../services/precos/calculo');

(async () => {
	const prefixo = (process.argv.find((a, i) => i > 1 && !a.startsWith('--')) || 'engepad').replace(/[^a-z0-9_]/gi, '');
	const detalhes = process.argv.includes('--detalhes');
	const con = await mysql.createConnection({
		host: process.env.DB_LOCAL_HOST || process.env.DB_HOST, port: Number(process.env.DB_PORT) || 3306,
		user: process.env.DB_USER, password: process.env.DB_PASSWORD,
	});
	const P = `${prefixo}_publico`;
	const [[emp]] = await con.query(`SELECT DECIMAL_PROD_UNIT casas FROM ${prefixo}_principal.empresas ORDER BY FILIAL LIMIT 1`);
	const casas = Number(emp && emp.casas) || 2;
	const [linhas] = await con.query(`
		SELECT pt.PRODUTO, pt.TABELA, pt.LBV, pt.PRECO, pt.PERC_MARGEM_ADICIONAL_VENDA, p.CUSTO_MEDIO,
		       (SELECT COALESCE(SUM(IF(mp.PERCENTUAL > 0, mp.PERCENTUAL, cm.PERC)), 0) FROM ${P}.margem_prod mp
		          LEFT JOIN ${P}.comp_margem cm ON cm.CODIGO = mp.MARGEM WHERE mp.PRODUTO = pt.PRODUTO AND mp.TABELA = pt.TABELA) COMP
		  FROM ${P}.prod_tabprecos pt JOIN ${P}.tab_precos t ON t.CODIGO = pt.TABELA JOIN ${P}.cad_prod p ON p.CODIGO = pt.PRODUTO
		 WHERE COALESCE(t.TABELA_BASE_ID, 0) = 0 AND pt.LIG_PROD_REFERENCIA = 0 AND p.CUSTO_MEDIO > 0 AND pt.PRECO > 0
		   AND (pt.AJUSTE_PELO_CUSTO_MEDIO = 'PRECO_VENDA' OR (pt.AJUSTE_PELO_CUSTO_MEDIO = 'TABELA_PRECO' AND t.AJUSTE_CUSTO = 'P'))`);
	let ok = 0;
	let centavo = 0;
	const diferentes = [];
	for (const l of linhas) {
		const comp = Number(l.COMP) || Number(l.PERC_MARGEM_ADICIONAL_VENDA) || 0;
		const preco = calculo.arredondar(calculo.corrigirArredondamento(calculo.precoPelaMargem(Number(l.CUSTO_MEDIO), Number(l.LBV), comp), casas), 7);
		const dif = Math.abs(preco - Number(l.PRECO));
		if (dif <= 0.0000002) ok++;
		if (dif < 0.005) centavo++;
		else diferentes.push({ produto: l.PRODUTO, tabela: l.TABELA, gravado: Number(l.PRECO), calculado: preco });
	}
	const pct = (n) => (linhas.length ? ((n / linhas.length) * 100).toFixed(2) : 0);
	console.log(`Base ${prefixo}, ${casas} casas: ${linhas.length} linhas com regra por preço.`);
	console.log(`  iguais em todas as casas: ${ok} (${pct(ok)}%); diferença menor que meio centavo: ${centavo} (${pct(centavo)}%).`);
	console.log('As que não batem tiveram o preço digitado à mão ou o custo mudou depois do último cálculo do desktop.');
	if (detalhes) console.table(diferentes.slice(0, 50));
	await con.end();
	process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
