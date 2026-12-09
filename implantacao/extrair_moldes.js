#!/usr/bin/env node
/*
 * Extrai de uma base de referência os moldes que o seed da implantação grava na base nova: as séries de nota e as quatro
 * transações padrão do Comércio (Compra de mercadoria, Venda de mercadoria, Devolução de compra, Devolução de venda). Só SELECT.
 *
 * Uso: node implantacao/extrair_moldes.js [prefixo_referencia=camacho]
 * Saída: services/implantacao/seed/moldes/series.json e transacoes.json (revise o diff antes de versionar).
 *
 * O molde leva só os cadastros do módulo fiscal que dependem da empresa (séries, transações); os números (ULT_NF), os vínculos com
 * outros cadastros (centro de custo, setor, séries) e os códigos de cadastros da empresa de origem são refeitos pelo seed.
 * As regras de ICMS/PIS/COFINS (regras_icms, itens_regra_*) NÃO entram aqui: dependem da UF e do regime e são definidas pelo fiscal.
 */
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

const REFERENCIA = process.argv[2] || 'camacho';
const CODIGOS_TRANSACAO = [1, 2, 3, 4];
const PASTA = path.join(__dirname, '..', 'services', 'implantacao', 'seed', 'moldes');

(async () => {
	if (!/^[a-z][a-z0-9_]{1,29}$/.test(REFERENCIA)) throw new Error('Prefixo de referência inválido');
	const c = await mysql.createConnection({
		host: process.env.DB_LOCAL_HOST || process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
		dateStrings: true, connectTimeout: 15000,
	});
	try {
		const [series] = await c.query(`SELECT * FROM \`${REFERENCIA}_principal\`.series WHERE FILIAL = 1 ORDER BY CODIGO`);
		const [transacoes] = await c.query(`SELECT * FROM \`${REFERENCIA}_principal\`.transacoes WHERE FILIAL = 1 AND CODIGO IN (?) ORDER BY CODIGO`, [CODIGOS_TRANSACAO]);
		if (transacoes.length !== CODIGOS_TRANSACAO.length) throw new Error(`A base ${REFERENCIA} não tem as transações ${CODIGOS_TRANSACAO.join(', ')} na filial 1`);
		fs.mkdirSync(PASTA, { recursive: true });
		const limpar = (l) => Object.fromEntries(Object.entries(l).filter(([, v]) => v !== null));
		fs.writeFileSync(path.join(PASTA, 'series.json'), `${JSON.stringify(series.map(limpar), null, '\t')}\n`);
		fs.writeFileSync(path.join(PASTA, 'transacoes.json'), `${JSON.stringify(transacoes.map(limpar), null, '\t')}\n`);
		console.log(`${series.length} série(s) e ${transacoes.length} transação(ões) de ${REFERENCIA} em ${PASTA}`);
	} finally {
		await c.end();
	}
})().catch((e) => { console.error(e.message); process.exit(1); });
