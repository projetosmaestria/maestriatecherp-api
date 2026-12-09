const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const servidores = require('./servidor');

const { ErroImplantacao } = servidores;

/*
 * Aplica os scripts de scripts_banco/ (mudanças de estrutura e de catálogo que só o SAX Web exige; não vão pelo
 * cadastro central de versões do desktop) na base de um prefixo: a modelo, ao ser criada ou renovada, e a base nova, como
 * garantia de que está na estrutura que esta versão da API espera.
 *
 * Os scripts são reexecutáveis (README da pasta) e alguns dependem de outros (ex.: o das alçadas antes dos gatilhos de
 * ct_pagar). Em vez de repetir aqui a ordem do README, roda todos e repete os que falharam até nenhum avançar mais: o que
 * dependia de outro passa na rodada seguinte. Erro de objeto que já existe (coluna, índice, tabela duplicada) conta como
 * aplicado. Os scripts de scripts_banco/versao_sax/ não entram: vêm pelo "Atualizar banco" (cadastro central).
 */

const PASTA = path.join(__dirname, '..', '..', 'scripts_banco');
// Erros que só dizem que o script já foi aplicado antes
const JA_APLICADO = /Duplicate column name|Duplicate key name|already exists|Duplicate entry|Duplicate foreign key|Can't write; duplicate key|errno: 121/i;
// Alguns scripts consultam o information_schema do servidor inteiro: em servidor com centenas de bases demoram
const TEMPO_LIMITE_SCRIPT_MS = 5 * 60 * 1000;

/** Scripts da pasta, em ordem alfabética (só os da raiz, sem versao_sax/). */
function listarScripts(pasta = PASTA) {
	return fs.readdirSync(pasta).filter((n) => /^script_.+\.sql$/i.test(n)).sort();
}

const semAviso = (texto) => String(texto || '').split(/\r?\n/).map((l) => l.trim())
	.filter((l) => l && !/using a password on the command line/i.test(l)).slice(-4).join(' | ');

/**
 * Roda um script no servidor, com ${DB_PREFIX} trocado pelo prefixo e o banco principal selecionado (vários scripts não têm USE: quem os
 * aplica à mão seleciona o banco antes). Resolve { ok, ja, erro }.
 */
function rodar(programas, servidor, prefixo, arquivo, limiteMs = TEMPO_LIMITE_SCRIPT_MS) {
	return new Promise((ok) => {
		const sql = fs.readFileSync(arquivo, 'utf8').replace(/\$\{DB_PREFIX\}/g, prefixo);
		const filho = spawn(programas.cliente, ['-h', servidor.host, '-P', String(servidor.port), '-u', servidor.user, '--default-character-set=utf8', `${prefixo}_principal`],
			{ env: { ...process.env, MYSQL_PWD: servidor.password }, windowsHide: true });
		let erro = '';
		const timer = setTimeout(() => { erro += ' tempo esgotado'; filho.kill(); }, limiteMs);
		filho.stderr.on('data', (d) => { erro += d; });
		filho.stdout.resume();
		filho.stdin.on('error', () => {});
		filho.on('error', (e) => { clearTimeout(timer); ok({ ok: false, erro: e.message }); });
		filho.on('close', (codigo) => {
			clearTimeout(timer);
			const texto = semAviso(erro);
			if (codigo === 0) ok({ ok: true });
			else if (JA_APLICADO.test(texto)) ok({ ok: true, ja: true });
			else ok({ ok: false, erro: texto || `mysql terminou com o código ${codigo}` });
		});
		filho.stdin.end(sql);
	});
}

/**
 * Aplica todos os scripts (ou só os de `somente`), repetindo os que falharam enquanto a rodada avançar.
 * Devolve { aplicados, ja_aplicados, falhas: [{ script, erro }] }.
 */
async function aplicarScripts({ servidor, prefixo, pasta = PASTA, somente = null, limiteMs = TEMPO_LIMITE_SCRIPT_MS, aoAvancar = () => {} }) {
	const programas = await servidores.localizarProgramas();
	let pendentes = listarScripts(pasta).filter((n) => !somente || somente.includes(n));
	const resultado = { aplicados: 0, ja_aplicados: 0, falhas: [] };
	const erros = new Map();
	for (let rodada = 1; pendentes.length; rodada += 1) {
		const falharam = [];
		for (const nome of pendentes) {
			aoAvancar(`Script ${nome}${rodada > 1 ? ` (rodada ${rodada})` : ''}`);
			const r = await rodar(programas, servidor, prefixo, path.join(pasta, nome), limiteMs);
			if (r.ok) {
				if (r.ja) resultado.ja_aplicados += 1; else resultado.aplicados += 1;
			} else {
				falharam.push(nome);
				erros.set(nome, r.erro);
			}
		}
		if (falharam.length === pendentes.length) {
			resultado.falhas = falharam.map((script) => ({ script, erro: erros.get(script) }));
			break;
		}
		pendentes = falharam;
	}
	return resultado;
}

module.exports = { aplicarScripts, listarScripts, rodar, PASTA, ErroImplantacao };
