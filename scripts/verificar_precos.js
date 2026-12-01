#!/usr/bin/env node
/*
 * Trava contra regressão da regra "custos e preços só por services/precos/" (api/CLAUDE.md).
 * Procura no código da API gravações (INSERT, UPDATE, DELETE, REPLACE, métodos de model) nas tabelas e colunas de
 * custo e preço fora de services/precos/ e falha (código 1) se encontrar.
 *
 *   node scripts/verificar_precos.js        (também roda no `npm test`, em test/precos/trava.test.js)
 *
 * Exceção pontual (só leitura, ex.: lista de tabelas para conferir uso antes de excluir): comente a linha com
 * `precos-somente-leitura` e explique o motivo.
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const PASTAS = ['controllers', 'services', 'utils', 'routes', 'repositories', 'scripts', 'middlewares'];
const IGNORAR = [path.join('services', 'precos') + path.sep, path.join('scripts', 'verificar_precos.js'), path.join('scripts', 'conferir_precos.js')];

const TABELAS = ['prod_tabprecos', 'descmax_prod', 'grade_tabprecos', 'margem_prod', 'margem_grade', 'descmax_grade', 'historico_custo_produto', 'log_prod'];
const COLUNAS_CUSTO = ['CUSTO_MEDIO', 'ULT_CUSTO', 'ULT_RECALC', 'BLOQ_RECALC'];

const T = TABELAS.join('|');
const REGRAS = [
	{ nome: 'SQL que grava em tabela de preço', re: new RegExp(`\\b(UPDATE|INSERT\\s+INTO|DELETE\\s+FROM|REPLACE\\s+INTO)\\s+[\\w\`$.{}()'"]*\\b(${T})\\b`, 'i') },
	{ nome: 'SQL que altera custo em cad_prod', re: new RegExp(`\\bUPDATE\\s+[\\w\`$.{}()'"]*\\bcad_prod\\b[\\s\\S]{0,400}?\\bSET\\b[^;]{0,600}?\\b(${COLUNAS_CUSTO.join('|')})\\s*=`, 'i') },
	{ nome: 'nome de tabela de preço em lista (gravação dinâmica)', re: new RegExp(`['"\`](${T})['"\`]`) },
	{ nome: 'model de preço gravando', re: /TabelaPrecoProduto\w*\.(create|update|destroy|bulkCreate|upsert)\(|\btabProd\.(update|destroy)\(/ },
	{ nome: 'model de produto gravando custo', re: /\.(update|create|bulkCreate|upsert)\(\s*\{[^}]{0,300}\b(custo_medio|ult_custo|bloq_recalc|ult_recalc)\s*:/i },
];

function arquivos(pasta) {
	const lista = [];
	if (!fs.existsSync(pasta)) return lista;
	for (const nome of fs.readdirSync(pasta)) {
		const caminho = path.join(pasta, nome);
		const st = fs.statSync(caminho);
		if (st.isDirectory()) { if (nome !== 'node_modules') lista.push(...arquivos(caminho)); } else if (nome.endsWith('.js')) lista.push(caminho);
	}
	return lista;
}

/** Devolve [{arquivo, linha, regra, trecho}] das gravações fora do serviço. */
function verificar() {
	const achados = [];
	for (const pasta of PASTAS) {
		for (const arquivo of arquivos(path.join(RAIZ, pasta))) {
			const relativo = path.relative(RAIZ, arquivo);
			if (IGNORAR.some((i) => relativo.startsWith(i) || relativo === i)) continue;
			const texto = fs.readFileSync(arquivo, 'utf8');
			const linhas = texto.split('\n');
			for (const regra of REGRAS) {
				const global = new RegExp(regra.re.source, `${regra.re.flags.replace('g', '')}g`);
				let m;
				while ((m = global.exec(texto))) {
					const numero = texto.slice(0, m.index).split('\n').length;
					const linha = linhas[numero - 1] || '';
					const fim = texto.slice(0, m.index + m[0].length).split('\n').length;
					const bloco = linhas.slice(numero - 1, fim).join('\n');
					if (!/precos-somente-leitura/.test(bloco) && !/^\s*(\/\/|\*)/.test(linha)) {
						achados.push({ arquivo: relativo, linha: numero, regra: regra.nome, trecho: linha.trim().slice(0, 160) });
					}
					if (global.lastIndex === m.index) global.lastIndex++;
				}
			}
		}
	}
	return achados;
}

if (require.main === module) {
	const achados = verificar();
	if (!achados.length) {
		console.log('OK: nenhuma gravação de custo ou preço fora de services/precos/.');
		process.exit(0);
	}
	console.error(`Gravações de custo/preço fora de services/precos/ (${achados.length}):`);
	for (const a of achados) console.error(`  ${a.arquivo}:${a.linha}  [${a.regra}]  ${a.trecho}`);
	console.error('Use as funções de services/precos/ (ver services/precos/README.md).');
	process.exit(1);
}

module.exports = { verificar, TABELAS, COLUNAS_CUSTO };
