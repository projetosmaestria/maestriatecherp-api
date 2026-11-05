// Conexão direta (mysql2) com o MySQL dos testes de integração: cria/apaga os bancos de teste, grava os dados dos
// cenários e lê as tabelas para conferir os invariantes. A API, nos testes, usa as conexões dela (Sequelize).
//
// Variáveis (todas opcionais):
//   INTEGRACAO_DB_HOST / INTEGRACAO_DB_PORT   servidor (padrão 127.0.0.1:3307, o MySQL 5.6 local do container mysql56)
//   INTEGRACAO_DB_USER / INTEGRACAO_DB_PASSWORD  credenciais (padrão: DB_USER / DB_PASSWORD do .env da API)
//   INTEGRACAO_PREFIXO                        prefixo dos bancos de teste (padrão itbaixa → itbaixa_principal, ...)
//   INTEGRACAO_ORIGEM                         prefixo de onde a estrutura é copiada (padrão demo)
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '..', '.env') });

const BANCOS = ['publico', 'principal', 'financeiro', 'xlog', 'producao'];
const PROIBIDOS = ['engepad', 'demo'];

function config() {
	const prefixo = process.env.INTEGRACAO_PREFIXO || 'itbaixa';
	if (!/^[a-z][a-z0-9]*$/.test(prefixo) || PROIBIDOS.includes(prefixo) || !prefixo.startsWith('it')) {
		throw new Error(`Prefixo de teste inválido: "${prefixo}". Use um prefixo descartável começando com "it" (ex.: itbaixa); nunca engepad nem demo.`);
	}
	return {
		host: process.env.INTEGRACAO_DB_HOST || '127.0.0.1',
		port: Number(process.env.INTEGRACAO_DB_PORT || 3307),
		user: process.env.INTEGRACAO_DB_USER || process.env.DB_USER,
		password: process.env.INTEGRACAO_DB_PASSWORD !== undefined ? process.env.INTEGRACAO_DB_PASSWORD : process.env.DB_PASSWORD,
		prefixo,
		origem: process.env.INTEGRACAO_ORIGEM || 'demo',
	};
}

async function conectar({ banco = null } = {}) {
	const mysql = require('mysql2/promise');
	const c = config();
	const con = await mysql.createConnection({
		host: c.host, port: c.port, user: c.user, password: c.password, database: banco || undefined,
		charset: 'utf8mb4', dateStrings: true, multipleStatements: true, supportBigNumbers: true, bigNumberStrings: false,
	});
	// Mesmo modo do servidor do desktop (MySQL 5.6, não estrito): colunas omitidas recebem o valor padrão
	await con.query("SET SESSION sql_mode = 'NO_ENGINE_SUBSTITUTION'");
	return con;
}

/** Nome completo de uma tabela de teste: T('financeiro', 'ct_receb') → `itbaixa_financeiro`.`ct_receb`. */
const T = (banco, tabela) => `\`${config().prefixo}_${banco}\`.\`${tabela}\``;

module.exports = { BANCOS, config, conectar, T };
