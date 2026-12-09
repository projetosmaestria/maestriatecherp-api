#!/usr/bin/env node
/*
 * Aplica os scripts de scripts_banco/ (os da raiz, reexecutáveis) num prefixo: usado para deixar a base modelo na estrutura
 * que esta versão da API espera (depois de criar_modelo.sh e de cada atualização). A rota POST /implantacao faz o mesmo na base
 * nova. Os scripts de scripts_banco/versao_sax/ vêm pelo "Atualizar banco" (cadastro central), não por aqui.
 *
 * Uso: node implantacao/aplicar_scripts.js [prefixo] [script.sql ...]   (padrão: o MODELO_PREFIXO do .env, senão "modelo"; sem scripts, todos)
 * Servidor: DB_LOCAL_HOST (ou DB_HOST) do .env da API; usuário e senha: DB_USER/DB_PASSWORD.
 */
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const servidores = require('../services/implantacao/servidor');
const { aplicarScripts } = require('../services/implantacao/scripts_api');

(async () => {
	const prefixo = process.argv[2] || servidores.prefixoModelo();
	if (!/^[A-Za-z0-9_]{1,40}$/.test(prefixo)) throw new Error(`Prefixo inválido: ${prefixo}`);
	const servidor = servidores.servidorOrigem();
	console.log(`Aplicando scripts_banco em ${prefixo}_* (${servidor.host})...`);
	const somente = process.argv.slice(3);
	// 30 minutos por script: alguns varrem o information_schema do servidor inteiro
	const r = await aplicarScripts({ servidor, prefixo, somente: somente.length ? somente : null, limiteMs: 30 * 60 * 1000, aoAvancar: (texto) => process.stdout.write(`\r${texto}`.padEnd(100)) });
	console.log(`\nAplicados: ${r.aplicados}; já aplicados: ${r.ja_aplicados}; com falha: ${r.falhas.length}`);
	r.falhas.forEach((f) => console.log(`  ${f.script}: ${f.erro}`));
	process.exit(r.falhas.length ? 2 : 0);
})().catch((erro) => { console.error(erro.message); process.exit(1); });
