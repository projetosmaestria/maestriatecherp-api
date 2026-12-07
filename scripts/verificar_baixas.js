#!/usr/bin/env node
/*
 * Trava contra regressão da regra "baixa de títulos só pelo serviço único" (api/CLAUDE.md, "Baixa de títulos").
 * Procura no código da API gravações de baixa fora de services/financeiro/baixa/ e services/financeiro/caixa_balcao.js:
 *   - UPDATE em ct_receb/ct_pagar que mexe em VALOR_PAGO, DATA_PGTO ou COD_CAIXA;
 *   - INSERT em ct_receb/ct_pagar que já grava VALOR_PAGO, DATA_PGTO ou COD_CAIXA;
 *   - INSERT, UPDATE, DELETE ou REPLACE nas tabelas da baixa e do caixa (contas_mvtos, caixas_mvtos, mv_caixa, mov_caixa);
 *   - INSERT, UPDATE, DELETE ou REPLACE nas tabelas das espécies da baixa (cheques, contas_cheques, cartao_mvtos, contas_cartoes,
 *     cred_clie, cred_forn, contas_cred, caixas_cred) e gravação pelos models de cheques/cartões a receber; exceções (PERMITIDOS): a
 *     conciliadora de cartões marca o recebível como baixado (UPDATE cartao_mvtos em services/financeiro/conciliadora/baixa.js) e o
 *     cadastro/ocorrências dos cheques recebidos e os depósitos de cheques gravam a tabela cheques
 *     (services/financeiro/cheque_recebido/, services/financeiro/deposito_cheque/gravacao.js, services/financeiro/desconto_cheque/);
 *   - gravação por model (create/update/upsert) com valor_pago, data_pagamento ou cod_caixa;
 *   - nome dessas tabelas em lista entre aspas (gravação dinâmica).
 * Falha (código 1) se encontrar.
 *
 *   node scripts/verificar_baixas.js        (também roda no `npm test`, em test/financeiro/baixa_trava.test.js)
 *
 * Exceção pontual (só leitura, ou título que nasce em aberto com VALOR_PAGO 0): comente a linha (ou uma das duas
 * linhas acima) com `baixas-somente-leitura` e explique o motivo.
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const PASTAS = ['controllers', 'services', 'utils', 'routes', 'repositories', 'scripts', 'middlewares'];
const IGNORAR = [
	path.join('services', 'financeiro', 'baixa') + path.sep,
	path.join('services', 'financeiro', 'caixa_balcao.js'),
	path.join('scripts', 'verificar_baixas.js'),
];

const TITULOS = 'ct_receb|ct_pagar';
const TABELAS = ['contas_mvtos', 'caixas_mvtos', 'mv_caixa', 'mov_caixa'];
const COLUNAS = 'VALOR_PAGO|DATA_PGTO|COD_CAIXA';
const T = TABELAS.join('|');
// Tabelas das espécies da baixa de recebimentos (cheque, cartão e crédito do cliente): só gravação por SQL é procurada
// (listas entre aspas de leitura, como as de "registro em uso", continuam permitidas)
const TABELAS_ESPECIES = ['cheques', 'contas_cheques', 'cartao_mvtos', 'contas_cartoes', 'cred_clie', 'cred_forn', 'contas_cred', 'caixas_cred'];
const TE = TABELAS_ESPECIES.join('|');
// Gravações permitidas fora do serviço: arquivo → tabelas
const PERMITIDOS = {
	[path.join('services', 'financeiro', 'conciliadora', 'baixa.js')]: ['cartao_mvtos'],
	// Cadastro e ocorrências dos cheques recebidos (Novo, Alterar, Excluir, devolução, desfazer substituição, troca):
	// são o dono da tabela cheques (CADCHEQUES.pas/CHEQUES.pas/DevolucaoCheque.pas). Não gravam baixa: o caixa vai por
	// caixa_balcao (lancar, excluirLancamento, gravarSaldos) e a conta por baixa/conta.js.
	[path.join('services', 'financeiro', 'cheque_recebido', 'gravacao.js')]: ['cheques'],
	[path.join('services', 'financeiro', 'cheque_recebido', 'ocorrencias.js')]: ['cheques'],
	// Depósitos de cheques (CadDepositoCheques.pas/DepositoCheques.pas): situação, conta, data e lançamento do depósito
	// no cheque. Não grava baixa: o crédito na conta vai por baixa/conta.js.
	[path.join('services', 'financeiro', 'deposito_cheque', 'gravacao.js')]: ['cheques'],
	// Descontos de cheques (CadDescCheques.pas/DescCheques.pas/CancelarDescCheque.pas): situação, conta e lançamento do
	// desconto no cheque, cheques de entrada criados ao efetuar e o cancelamento/estorno do desconto do cheque. Não gravam
	// baixa: a conta vai por baixa/conta.js e os encargos por baixa.gerarPagamentoBaixado.
	[path.join('services', 'financeiro', 'desconto_cheque', 'gravacao.js')]: ['cheques'],
	[path.join('services', 'financeiro', 'desconto_cheque', 'efetivacao.js')]: ['cheques'],
	[path.join('services', 'financeiro', 'desconto_cheque', 'cancelamento.js')]: ['cheques'],
};

const REGRAS = [
	{ nome: 'UPDATE de baixa em título', re: new RegExp(`\\bUPDATE\\s+[\\w\`$.{}()'"]*\\b(${TITULOS})\\b[\\s\\S]{0,200}?\\bSET\\b[^;]{0,800}?\\b(${COLUNAS})\\s*=`, 'i') },
	{ nome: 'INSERT de título já baixado', re: new RegExp(`\\bINSERT\\s+INTO\\s+[\\w\`$.{}()'"]*\\b(${TITULOS})\\b[^;]{0,1500}?\\b(${COLUNAS})\\b`, 'i') },
	{ nome: 'SQL que grava em tabela da baixa/caixa', re: new RegExp(`\\b(UPDATE|INSERT\\s+INTO|DELETE\\s+FROM|REPLACE\\s+INTO)\\s+[\\w\`$.{}()'"]*\\b(${T})\\b`, 'i') },
	{ nome: 'nome de tabela da baixa/caixa em lista (gravação dinâmica)', re: new RegExp(`['"\`](${T})['"\`]`) },
	{ nome: 'model gravando baixa', re: /\.(update|create|bulkCreate|upsert)\(\s*\{[^}]{0,400}\b(valor_pago|data_pagamento|cod_caixa)\s*:/i },
	{ nome: 'SQL que grava em tabela de espécie da baixa (cheque, cartão, crédito)', re: new RegExp(`\\b(UPDATE|INSERT\\s+INTO|INSERT|DELETE\\s+FROM|REPLACE\\s+INTO)\\s+[\\w\`$.{}()'"]*\\b(${TE})\\b`, 'i'), tabelas: true },
	{ nome: 'model de cheque/cartão a receber gravando', re: /\b(ChequeReceber|CartaoReceber)\s*\.\s*(create|update|destroy|bulkCreate|upsert)\s*\(/ },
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

/** Devolve [{arquivo, linha, regra, trecho}] das gravações de baixa fora do serviço. */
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
					const bloco = linhas.slice(Math.max(0, numero - 3), fim).join('\n');
					const tabela = regra.tabelas ? String(m[2] || '').toLowerCase() : '';
					const permitido = tabela && (PERMITIDOS[relativo] || []).includes(tabela);
					if (!permitido && !/baixas-somente-leitura/.test(bloco) && !/^\s*(\/\/|\*)/.test(linha)) {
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
		console.log('OK: nenhuma gravação de baixa fora de services/financeiro/baixa/ e services/financeiro/caixa_balcao.js.');
		process.exit(0);
	}
	console.error(`Gravações de baixa fora do serviço único (${achados.length}):`);
	for (const a of achados) console.error(`  ${a.arquivo}:${a.linha}  [${a.regra}]  ${a.trecho}`);
	console.error('Use services/financeiro/baixa/ (ver "Baixa de títulos" no api/CLAUDE.md).');
	process.exit(1);
}

module.exports = { verificar, TABELAS, TABELAS_ESPECIES };
