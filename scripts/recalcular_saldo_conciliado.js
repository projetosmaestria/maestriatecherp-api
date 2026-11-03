#!/usr/bin/env node
/*
 * Confere (e, só com --aplicar, corrige) o SALDO_CONCILIADO das contas movimento (ct_mvto) contra a soma dos lançamentos
 * conciliados (mv_conta, CONCILIADO = 'S' com data de conciliação válida: entrada soma, saída subtrai).
 * A conciliação do extrato do SAX Web antigo não mexia nesse saldo, por isso há contas divergentes. A correção depende
 * de aprovação à parte: sem --aplicar o script só lista. Com --aplicar, grava backup bkp_ct_mvto_saldo_<AAAAMMDD> antes.
 *
 * Uso: node scripts/recalcular_saldo_conciliado.js <prefixo> [--host 127.0.0.1] [--porta 3307] [--aplicar]
 */
require('dotenv').config();
const mysql = require('mysql2/promise');

const args = process.argv.slice(2);
const prefixo = args.find((a) => !a.startsWith('--') && !/^\d/.test(a) && !/^\d+\.\d+/.test(a));
const valor = (nome, padrao) => { const i = args.indexOf(`--${nome}`); return i >= 0 ? args[i + 1] : padrao; };
const aplicar = args.includes('--aplicar');

(async () => {
	if (!prefixo) { console.error('Informe o prefixo do cliente (ex.: engepad).'); process.exit(1); }
	const c = await mysql.createConnection({ host: valor('host', '127.0.0.1'), port: Number(valor('porta', 3307)), user: process.env.DB_USER, password: process.env.DB_PASSWORD });
	const F = `\`${prefixo}_financeiro\``;
	const [linhas] = await c.query(`SELECT c.CODIGO AS codigo, TRIM(c.NOME) AS nome, c.SALDO_CONCILIADO AS gravado,
		ROUND(IFNULL((SELECT SUM(IF(m.CREDITO_DEBITO = 'C', m.VALOR, -m.VALOR)) FROM ${F}.mv_conta m
		 WHERE m.CONTA = c.CODIGO AND m.CONCILIADO = 'S' AND m.DATA_CONCILIACAO > '1900-01-01'), 0), 2) AS calculado
		FROM ${F}.ct_mvto c ORDER BY c.CODIGO`);
	const divergentes = linhas.filter((l) => Math.abs(Number(l.gravado) - Number(l.calculado)) >= 0.01);
	console.log(`${prefixo}: ${linhas.length} contas, ${divergentes.length} com SALDO_CONCILIADO diferente da soma dos conciliados.`);
	divergentes.forEach((l) => console.log(`  ${l.codigo} ${l.nome}: gravado ${l.gravado} · soma ${l.calculado} · diferença ${(Number(l.gravado) - Number(l.calculado)).toFixed(2)}`));
	if (aplicar && divergentes.length) {
		const d = new Date();
		const bkp = `bkp_ct_mvto_saldo_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
		await c.query(`CREATE TABLE IF NOT EXISTS ${F}.\`${bkp}\` AS SELECT CODIGO, SALDO_SISTEMA, SALDO_CONCILIADO FROM ${F}.ct_mvto`);
		for (const l of divergentes) await c.query(`UPDATE ${F}.ct_mvto SET SALDO_CONCILIADO = ? WHERE CODIGO = ?`, [l.calculado, l.codigo]);
		console.log(`Corrigidas ${divergentes.length} conta(s); backup em ${prefixo}_financeiro.${bkp}.`);
	} else if (divergentes.length) console.log('Nada foi gravado (use --aplicar depois da aprovação).');
	await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
