#!/usr/bin/env node
/*
 * Trava contra regressão da regra "estoque só pela rotina única" (api/CLAUDE.md) para lotes/séries: procura no código
 * da API gravações (INSERT, UPDATE, DELETE, REPLACE) em lote_serie_setor, mvto_lotes_series e lotes_series_movint
 * (lotes escolhidos da requisição/transferência, que o desktop aplica ao efetuar), e INSERT/UPDATE/REPLACE em
 * lotes_series (e DELETE em lotes_series), e gravações nas reservas/vínculos de lote por documento (lotes_series_orca,
 * _comp, _ped_fatur, _lote, _comp_lote, _empenho, _requer, _balanco), fora de services/estoque/movimento.js e
 * services/estoque/lotes.js, e falha (código 1) se encontrar.
 *
 *   node scripts/verificar_lotes.js        (também roda no `npm test`, em test/estoque/lotes_trava.test.js)
 *
 * Exceção pontual (só leitura): comente a linha com `lotes-somente-leitura` e explique o motivo.
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const PASTAS = ['controllers', 'services', 'utils', 'routes', 'repositories', 'scripts', 'middlewares', 'models'];
const IGNORAR = [path.join('services', 'estoque', 'movimento.js'), path.join('services', 'estoque', 'lotes.js'), path.join('scripts', 'verificar_lotes.js')];

// Reservas e vínculos de lote por documento (etapa 5): separação do pedido de venda/OP, pedido de compra, faturamento
// do pedido, lote de montagem, empenho do PPCP, requerimento e balanço
const RESERVAS = ['lotes_series_orca', 'lotes_series_comp', 'lotes_series_ped_fatur', 'lotes_series_lote', 'lotes_series_comp_lote',
	'lotes_series_empenho', 'lotes_series_requer', 'lotes_series_balanco'];
const PREFIXO = "[\\w`$.{}()'\"]*";
const REGRAS = [
	{ nome: 'SQL que grava saldo ou movimento de lote', re: new RegExp(`\\b(UPDATE|INSERT\\s+(IGNORE\\s+)?INTO|DELETE\\s+FROM|REPLACE\\s+INTO)\\s+${PREFIXO}\\b(lote_serie_setor|mvto_lotes_series|lotes_series_movint)\\b`, 'i') },
	{ nome: 'SQL que cria ou altera lote/série', re: new RegExp(`\\b(UPDATE|INSERT\\s+(IGNORE\\s+)?INTO|REPLACE\\s+INTO)\\s+${PREFIXO}\\blotes_series\\b(?!_)`, 'i') },
	{ nome: 'SQL que exclui lote/série', re: new RegExp(`\\bDELETE\\s+FROM\\s+${PREFIXO}\\blotes_series\\b(?!_)`, 'i') },
	{ nome: 'SQL que grava reserva ou vínculo de lote por documento', re: new RegExp(`\\b(UPDATE|INSERT\\s+(IGNORE\\s+)?INTO|DELETE\\s+FROM|REPLACE\\s+INTO)\\s+${PREFIXO}\\b(${RESERVAS.join('|')})\\b`, 'i') },
	{ nome: 'nome de tabela de lote em lista (gravação dinâmica)', re: new RegExp(`['"\`](lote_serie_setor|mvto_lotes_series|lotes_series_movint|${RESERVAS.join('|')})['"\`]`) },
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

/** Devolve [{arquivo, linha, regra, trecho}] das gravações de lote fora da rotina. */
function verificar() {
	const achados = [];
	for (const pasta of PASTAS) {
		for (const arquivo of arquivos(path.join(RAIZ, pasta))) {
			const relativo = path.relative(RAIZ, arquivo);
			if (IGNORAR.includes(relativo)) continue;
			const texto = fs.readFileSync(arquivo, 'utf8');
			const linhas = texto.split('\n');
			for (const regra of REGRAS) {
				const global = new RegExp(regra.re.source, `${regra.re.flags.replace('g', '')}g`);
				let m;
				while ((m = global.exec(texto))) {
					const numero = texto.slice(0, m.index).split('\n').length;
					const linha = linhas[numero - 1] || '';
					if (!/lotes-somente-leitura/.test(linha) && !/^\s*(\/\/|\*)/.test(linha)) {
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
		console.log('OK: nenhuma gravação de lote/série fora da rotina única de estoque.');
		process.exit(0);
	}
	console.error(`Gravações de lote/série fora de services/estoque/movimento.js e lotes.js (${achados.length}):`);
	for (const a of achados) console.error(`  ${a.arquivo}:${a.linha}  [${a.regra}]  ${a.trecho}`);
	console.error('Passe os lotes à rotina única (mov.lotes em services/estoque/movimento.js).');
	process.exit(1);
}

module.exports = { verificar };
