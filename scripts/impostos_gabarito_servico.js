#!/usr/bin/env node
/*
 * D1 do plano de impostos: usa as chamadas REAIS ao serviço /sax/imposto do SAX desktop (registradas em <prefixo>_xlog.log, ação '1',
 * texto "API DE IMPOSTOS. CONTEUDO RECEBIDO: {...} CONTEUDO RESPOSTA: {...}") como GABARITO do serviço atual.
 *
 *   node scripts/impostos_gabarito_servico.js <prefixo> [--desde=2026-11-01] [--mostrar=10]
 *
 * Para cada chamada: roda a CalculadoraImpostos (Node) com a MESMA requisição, no mesmo banco, e compara com a resposta registrada
 * (zero centavo, services/impostos/comparar.js). Grava as chamadas em test/impostos/golden/servico/<prefixo>_NNN.json (LOCAL, não versionar:
 * contêm códigos reais de cliente e produto).
 *
 * SOMENTE LEITURA. O banco precisa estar na mesma situação das regras da época da chamada; chamadas antigas podem divergir por deriva.
 */
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');
const { CalculadoraImpostos } = require('../services/impostos/calculadora');
const { compararResultados } = require('../services/impostos/comparar');

const prefixo = process.argv[2];
const arg = (n, p) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.split('=')[1] : p; };
const desde = arg('desde', '2026-01-01'); const mostrar = Number(arg('mostrar', 10));
if (!prefixo) { console.error('uso: node scripts/impostos_gabarito_servico.js <prefixo> [--desde=AAAA-MM-DD] [--mostrar=N]'); process.exit(1); }

function consultaNomeada(conn) {
	return async (sql, params = {}) => {
		const valores = [];
		const texto = sql.replace(/:([A-Za-z_]\w*)/g, (m, nome) => { if (!(nome in params)) throw new Error(`parâmetro ausente: ${nome}`); valores.push(params[nome]); return '?'; });
		return (await conn.query(texto, valores))[0];
	};
}

(async () => {
	const conn = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, connectTimeout: 15000 });
	const [linhas] = await conn.query({ sql: `SELECT CODIGO, DATA, HORA, HISTORICO FROM \`${prefixo}_xlog\`.log WHERE DATA >= ? AND ACAO='1' AND HISTORICO LIKE 'API DE IMPOSTOS%' ORDER BY DATA, HORA`, values: [desde], timeout: 120000 });
	console.log(`${linhas.length} chamadas registradas em ${prefixo}_xlog desde ${desde}`);
	const pasta = path.join(__dirname, '..', 'test', 'impostos', 'golden', 'servico'); fs.mkdirSync(pasta, { recursive: true });

	const db = { publico: `${prefixo}_publico`, principal: `${prefixo}_principal`, consultar: consultaNomeada(conn) };
	const calc = new CalculadoraImpostos({ dbFactory: () => db });
	let iguais = 0; let analisadas = 0; const porCampo = {};

	for (const [n, l] of linhas.entries()) {
		const m = /CONTEUDO RECEBIDO:\s*(\{[\s\S]*\})\s*CONTEUDO RESPOSTA:\s*(\{[\s\S]*\})\s*$/.exec(l.HISTORICO);
		if (!m) { console.log(`#${n + 1} (${l.CODIGO}): formato não reconhecido`); continue; }
		let entrada; let saida;
		try { entrada = JSON.parse(m[1]); saida = JSON.parse(m[2]); } catch (e) { console.log(`#${n + 1}: JSON inválido (${e.message})`); continue; }
		fs.writeFileSync(path.join(pasta, `${prefixo}_${String(n + 1).padStart(3, '0')}.json`), JSON.stringify({ quando: `${String(l.DATA).slice(0, 10)} ${l.HORA}`, entrada, saida }, null, 1));
		analisadas++;
		let node;
		try { node = await calc.calcularDocumento(JSON.parse(JSON.stringify(entrada))); } catch (e) { console.log(`#${n + 1}: o Node deu erro: ${e.message}`); continue; }
		const r = compararResultados(saida, node);
		if (r.iguais) iguais++;
		console.log(`\n#${n + 1} ${String(l.DATA).slice(0, 10)} ${l.HORA} | ${(entrada.produtos || []).length} item(ns) | ${r.iguais ? 'IGUAL' : `${r.diferencas.length} diferença(s)`}`);
		for (const d of r.diferencas.slice(0, mostrar)) { console.log(`   item ${d.item} ${d.campo}: serviço=${d.desktop} node=${d.node}`); porCampo[d.campo] = (porCampo[d.campo] || 0) + 1; }
	}
	console.log(`\nresumo: ${iguais} de ${analisadas} chamadas idênticas ao serviço (zero centavo)`);
	if (Object.keys(porCampo).length) console.log('campos que mais divergem:', porCampo);
	await conn.end();
})().catch((e) => { console.error('ERRO:', e.code || e.message, e.stack ? '\n' + e.stack.split('\n').slice(0, 3).join('\n') : ''); process.exit(1); });
