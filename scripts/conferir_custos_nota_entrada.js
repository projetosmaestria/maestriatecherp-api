#!/usr/bin/env node
/*
 * Notas de entrada de compra lançadas pelo SAX Web ou pelo aplicativo antes da atualização automática dos custos
 * (services/precos/nota_entrada): lista os produtos cujo último custo, última compra e custo médio não foram
 * atualizados por elas, para conferência. SÓ LEITURA (SELECT numa transação READ ONLY); não recalcula nada.
 *
 *   node scripts/conferir_custos_nota_entrada.js <prefixo> [--desde AAAA-MM-DD] [--csv arquivo.csv]
 *
 * Usa DB_LOCAL_HOST (ou DB_HOST), DB_PORT, DB_USER e DB_PASSWORD do .env. Mostra códigos, descrição do produto e
 * valores; nunca o nome do fornecedor. A nota lançada pela web é reconhecida pelo registro de inclusão no log.
 * Situação do produto:
 *   conferir            nenhuma compra posterior atualizou o produto: último custo e custo médio estão sem esta nota
 *   compra posterior    outra nota já atualizou o último custo; o custo médio pode ter ficado sem esta nota
 */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const mysql = require('mysql2/promise');
const { ultimoCustoDoItem } = require('../services/precos/nota_entrada');

const args = process.argv.slice(2);
const opcao = (nome) => { const i = args.indexOf(`--${nome}`); return i >= 0 ? args[i + 1] : ''; };
const prefixo = args[0] && !args[0].startsWith('--') ? args[0] : '';
const desde = opcao('desde') || '2000-01-01';
if (!/^[a-z0-9_]+$/i.test(prefixo) || !/^\d{4}-\d{2}-\d{2}$/.test(desde)) {
	console.error('Uso: node scripts/conferir_custos_nota_entrada.js <prefixo> [--desde AAAA-MM-DD] [--csv arquivo.csv]');
	process.exit(2);
}

(async () => {
	const con = await mysql.createConnection({
		host: process.env.DB_LOCAL_HOST || process.env.DB_HOST, port: Number(process.env.DB_PORT) || 3306,
		user: process.env.DB_USER, password: process.env.DB_PASSWORD, dateStrings: true,
	});
	try {
		await con.query('SET SESSION TRANSACTION READ ONLY');
		await con.query('START TRANSACTION READ ONLY');
		const [linhas] = await con.query(`
			SELECT NF.CODIGO nota, NF.NUMERO_NF numero, NF.FILIAL empresa, DATE_FORMAT(NF.DATA_SAIDA_ENTRADA, '%Y-%m-%d') entrada,
			       T.CUSTO regra, MP.PRODUTO produto, TRIM(P.DESCRICAO) descricao, MP.QUANTIDADE quantidade, MP.VALOR_UNITARIO unitario, MP.VALOR_DESCONTO desconto,
			       MP.FATOR_QTDE fator, P.ULT_CUSTO ult_custo, P.CUSTO_MEDIO custo_medio, P.ULT_FATUR ult_fatur
			  FROM (SELECT DISTINCT CAST(REGISTRO_ID AS UNSIGNED) nota FROM \`${prefixo}_xlog\`.log_alteracao WHERE TABELA = 'cad_nf' AND ACAO = 'I') L
			  JOIN \`${prefixo}_principal\`.cad_nf NF ON NF.CODIGO = L.nota
			  JOIN \`${prefixo}_principal\`.transacoes T ON T.CODIGO = NF.TRANSACAO AND T.FILIAL = NF.FILIAL
			  JOIN \`${prefixo}_principal\`.mvto_produtos MP ON MP.CHAVE_MVTO = NF.CODIGO AND MP.TIPO = 'F'
			  JOIN \`${prefixo}_publico\`.cad_prod P ON P.CODIGO = MP.PRODUTO
			 WHERE T.TIPO = 'C' AND T.ENT_SAI = 'E' AND COALESCE(NF.CANCELADA, 'N') <> 'S' AND NF.DATA_SAIDA_ENTRADA >= ?
			 ORDER BY NF.CODIGO, MP.PRODUTO`, [desde]);
		// Notas que já atualizaram os custos: a auditoria do produto guarda o código da nota
		const [logs] = await con.query(`SELECT ALTERACOES FROM \`${prefixo}_xlog\`.log_alteracao WHERE TABELA = 'cad_prod' AND ALTERACOES LIKE '%nota_entrada%'`);
		const atualizadas = new Set();
		for (const l of logs) {
			try {
				for (const c of JSON.parse(String(l.ALTERACOES))) if (c.campo === 'nota_entrada' && c.para) atualizadas.add(Number(c.para));
			} catch (e) { /* registro antigo fora do formato */ }
		}
		const lista = linhas.filter((l) => !atualizadas.has(Number(l.nota))).map((l) => ({
			nota: l.nota, numero: l.numero, empresa: l.empresa, entrada: l.entrada, produto: l.produto, descricao: l.descricao,
			custo_na_nota: ultimoCustoDoItem(l, l.fator), ultimo_custo: Number(l.ult_custo), custo_medio: Number(l.custo_medio),
			recalcula_medio: ['A', 'E', 'I', 'P'].includes(String(l.regra || '').toUpperCase()) ? 'S' : 'N',
			situacao: Number(l.ult_fatur) > Number(l.nota) ? 'compra posterior' : 'conferir',
		}));
		const produtos = new Set(lista.map((l) => l.produto));
		console.log(`Base ${prefixo}: ${new Set(lista.map((l) => l.nota)).size} nota(s) de compra sem atualização de custo, ${produtos.size} produto(s), ${lista.filter((l) => l.situacao === 'conferir').length} item(ns) a conferir.`);
		if (opcao('csv')) {
			const campo = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
			const colunas = Object.keys(lista[0] || { nota: '' });
			fs.writeFileSync(opcao('csv'), `\ufeff${[colunas.join(';'), ...lista.map((l) => colunas.map((c) => campo(typeof l[c] === 'number' && !Number.isInteger(l[c]) ? String(l[c]).replace('.', ',') : l[c])).join(';'))].join('\r\n')}\r\n`);
			console.log(`Lista gravada em ${opcao('csv')}.`);
		} else if (lista.length) console.table(lista.slice(0, 100));
	} finally {
		await con.query('ROLLBACK').catch(() => {});
		await con.end();
	}
})().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });
