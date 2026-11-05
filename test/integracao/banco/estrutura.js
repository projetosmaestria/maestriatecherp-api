#!/usr/bin/env node
// Bancos descartáveis dos testes de integração (prefixo itbaixa_* por padrão): recria a ESTRUTURA a partir de um
// conjunto de bancos de origem (demo_* por padrão, que tem a mesma estrutura dos engepad_*) ou de um arquivo de
// estrutura exportado, e copia só os catálogos técnicos que a API lê (permissões e parâmetros do sistema).
// Nenhum dado de cliente é copiado; os dados de cada cenário são gravados pelos próprios testes (cenario.js).
// Mesma ideia do demo/criar_bancos.sh, sem depender do cliente mysql (só node + mysql2).
//
// Uso:
//   node test/integracao/banco/estrutura.js criar                  apaga e recria itbaixa_* copiando a estrutura de demo_*
//   node test/integracao/banco/estrutura.js criar --de-arquivo F   idem, a partir do arquivo exportado (CI, sem demo_*)
//   node test/integracao/banco/estrutura.js exportar F             grava em F a estrutura de demo_* (tabelas, views, triggers)
//                                                                  e os catálogos, com o prefixo trocado por __PREFIXO__
//   node test/integracao/banco/estrutura.js apagar                 apaga os bancos itbaixa_*
// Variáveis: ver conexao.js (INTEGRACAO_PREFIXO, INTEGRACAO_ORIGEM, INTEGRACAO_DB_*).
const fs = require('fs');
const zlib = require('zlib');
const { BANCOS, config, conectar } = require('./conexao');

// Catálogos técnicos (sem dados de empresa) copiados da origem: a API consulta para permissões e parâmetros
const CATALOGOS = [
	['principal', 'permissoes_modulo'], ['principal', 'permissoes_item'], ['principal', 'permissoes_funcoes'], ['principal', 'parametros'],
];
const MARCA = '__PREFIXO__';

const trocarPrefixo = (sql, de, para) => sql
	.replace(new RegExp(`\`${de}_(${BANCOS.join('|')}|sped_efd|pedagogico)\``, 'g'), `\`${para}_$1\``)
	.replace(new RegExp(`(^|[^a-zA-Z0-9_])${de}_(${BANCOS.join('|')}|sped_efd|pedagogico)`, 'g'), `$1${para}_$2`);
const semDefiner = (sql) => sql.replace(/DEFINER=`[^`]*`@`[^`]*`\s*/g, '');

async function existe(con, banco) {
	const [r] = await con.query('SELECT COUNT(*) n FROM information_schema.schemata WHERE schema_name = ?', [banco]);
	return r[0].n > 0;
}

async function apagar(con, prefixo = config().prefixo) {
	await con.query("SET FOREIGN_KEY_CHECKS = 0");
	for (const b of BANCOS) await con.query(`DROP DATABASE IF EXISTS \`${prefixo}_${b}\``);
}

/** Lê a estrutura da origem: [{ tipo, banco, nome, sql }] (sql com o prefixo da origem trocado pela marca). */
async function lerEstrutura(con, origem) {
	const itens = [];
	for (const b of BANCOS) {
		const banco = `${origem}_${b}`;
		if (!(await existe(con, banco))) throw new Error(`Banco de origem ${banco} não existe (crie o demo com demo/criar_bancos.sh ou use --de-arquivo).`);
		const [tabelas] = await con.query('SELECT table_name n, table_type t FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name', [banco]);
		for (const t of tabelas.filter((x) => x.t === 'BASE TABLE')) {
			const [[r]] = await con.query(`SHOW CREATE TABLE \`${banco}\`.\`${t.n}\``);
			itens.push({ tipo: 'tabela', banco: b, nome: t.n, sql: trocarPrefixo(r['Create Table'].replace(/ AUTO_INCREMENT=\d+/, ''), origem, MARCA) });
		}
		for (const t of tabelas.filter((x) => x.t === 'VIEW')) {
			const [[r]] = await con.query(`SHOW CREATE VIEW \`${banco}\`.\`${t.n}\``);
			itens.push({ tipo: 'view', banco: b, nome: t.n, sql: trocarPrefixo(semDefiner(r['Create View']), origem, MARCA) });
		}
		const [gatilhos] = await con.query('SELECT trigger_name n FROM information_schema.triggers WHERE trigger_schema = ? ORDER BY trigger_name', [banco]);
		for (const g of gatilhos) {
			const [[r]] = await con.query(`SHOW CREATE TRIGGER \`${banco}\`.\`${g.n}\``);
			itens.push({ tipo: 'trigger', banco: b, nome: g.n, sql: trocarPrefixo(semDefiner(r['SQL Original Statement']), origem, MARCA) });
		}
	}
	return itens;
}

/** Linhas dos catálogos na origem: [{ banco, tabela, linhas }]. */
async function lerCatalogos(con, origem) {
	const r = [];
	for (const [b, t] of CATALOGOS) {
		const [linhas] = await con.query(`SELECT * FROM \`${origem}_${b}\`.\`${t}\``);
		r.push({ banco: b, tabela: t, linhas });
	}
	return r;
}

async function executarEmParalelo(lista, n, fn) {
	let i = 0;
	const erros = [];
	await Promise.all(Array.from({ length: n }, async () => {
		while (i < lista.length) {
			const item = lista[i++];
			try { await fn(item); } catch (e) { erros.push({ item, erro: e }); }
		}
	}));
	return erros;
}

/** Cria os bancos de teste a partir da estrutura e dos catálogos (lidos da origem ou do arquivo). */
async function criar({ deArquivo = null } = {}) {
	const c = config();
	const inicio = Date.now();
	const con = await conectar();
	try {
		let estrutura;
		let catalogos;
		if (deArquivo) {
			const texto = zlib.gunzipSync(fs.readFileSync(deArquivo)).toString('utf8');
			const dados = JSON.parse(texto);
			estrutura = dados.estrutura;
			catalogos = dados.catalogos;
		} else {
			if (c.origem === c.prefixo) throw new Error('A origem não pode ser o próprio prefixo de teste.');
			estrutura = await lerEstrutura(con, c.origem);
			catalogos = await lerCatalogos(con, c.origem);
		}
		await apagar(con, c.prefixo);
		for (const b of BANCOS) await con.query(`CREATE DATABASE \`${c.prefixo}_${b}\` DEFAULT CHARACTER SET latin1`);
		const sqlDe = (item) => item.sql.split(MARCA).join(c.prefixo);

		// Tabelas em paralelo (várias conexões), sem conferir chaves estrangeiras durante a criação
		const conexoes = await Promise.all(Array.from({ length: 6 }, () => conectar()));
		for (const x of conexoes) await x.query('SET FOREIGN_KEY_CHECKS = 0');
		let k = 0;
		const errosTabelas = await executarEmParalelo(estrutura.filter((x) => x.tipo === 'tabela'), conexoes.length, async (item) => {
			const x = conexoes[k++ % conexoes.length];
			await x.query(`USE \`${c.prefixo}_${item.banco}\``);
			await x.query(sqlDe(item));
		});
		await Promise.all(conexoes.map((x) => x.end()));
		if (errosTabelas.length) throw new Error(`Falha ao criar tabelas: ${errosTabelas.slice(0, 5).map((e) => `${e.item.banco}.${e.item.nome}: ${e.erro.message}`).join('; ')}`);

		// Views (podem depender de outras views: até 5 voltas) e triggers
		let pendentes = estrutura.filter((x) => x.tipo === 'view');
		for (let volta = 0; volta < 5 && pendentes.length; volta++) {
			const falhas = [];
			for (const v of pendentes) {
				try { await con.query(`USE \`${c.prefixo}_${v.banco}\``); await con.query(sqlDe(v)); } catch (e) { falhas.push({ ...v, erro: e.message }); }
			}
			pendentes = falhas;
		}
		if (pendentes.length) throw new Error(`Falha ao criar views: ${pendentes.map((v) => `${v.banco}.${v.nome}: ${v.erro}`).join('; ')}`);
		for (const g of estrutura.filter((x) => x.tipo === 'trigger')) {
			await con.query(`USE \`${c.prefixo}_${g.banco}\``);
			await con.query(sqlDe(g));
		}

		// Catálogos
		for (const cat of catalogos) {
			if (!cat.linhas.length) continue;
			const colunas = Object.keys(cat.linhas[0]);
			for (let i = 0; i < cat.linhas.length; i += 500) {
				const lote = cat.linhas.slice(i, i + 500);
				await con.query(`INSERT INTO \`${c.prefixo}_${cat.banco}\`.\`${cat.tabela}\` (${colunas.map((x) => `\`${x}\``).join(',')}) VALUES ?`,
					[lote.map((l) => colunas.map((x) => l[x]))]);
			}
		}
		const qtd = estrutura.reduce((m, x) => ({ ...m, [x.tipo]: (m[x.tipo] || 0) + 1 }), {});
		return { prefixo: c.prefixo, origem: deArquivo || c.origem, ...qtd, segundos: Math.round((Date.now() - inicio) / 100) / 10 };
	} finally {
		await con.end();
	}
}

async function exportar(arquivo) {
	const c = config();
	const con = await conectar();
	try {
		const estrutura = await lerEstrutura(con, c.origem);
		const catalogos = await lerCatalogos(con, c.origem);
		fs.writeFileSync(arquivo, zlib.gzipSync(JSON.stringify({ origem: c.origem, gerado_em: new Date().toISOString(), estrutura, catalogos })));
		return { arquivo, itens: estrutura.length, catalogos: catalogos.map((x) => `${x.tabela}: ${x.linhas.length}`) };
	} finally {
		await con.end();
	}
}

module.exports = { criar, exportar, apagar: async () => { const con = await conectar(); try { await apagar(con); } finally { await con.end(); } } };

if (require.main === module) {
	const [acao, ...resto] = process.argv.slice(2);
	const opcao = (nome) => { const i = resto.indexOf(nome); return i >= 0 ? resto[i + 1] : null; };
	(async () => {
		if (acao === 'criar') console.log(await criar({ deArquivo: opcao('--de-arquivo') }));
		else if (acao === 'exportar') console.log(await exportar(resto[0] || 'estrutura_itbaixa.json.gz'));
		else if (acao === 'apagar') { await module.exports.apagar(); console.log(`Bancos ${config().prefixo}_* apagados.`); }
		else { console.error('Uso: node test/integracao/banco/estrutura.js criar [--de-arquivo F] | exportar F | apagar'); process.exit(2); }
	})().catch((e) => { console.error(e.message); process.exit(1); });
}
