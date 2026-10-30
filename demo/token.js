// Gera o JWT de um colaborador da base demo com o SECRET do .env da API (o mesmo formato do login),
// sem depender de arquivos externos. Nada sensível fica gravado aqui: o SECRET e as credenciais do
// banco vêm do .env, e o token de aplicação (header token-api-sax) é lido da tabela parametro_api_sax.
//
// Uso: node demo/token.js [codigo=1]   -> imprime o JWT
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const jwt = require('jsonwebtoken');
// Os bancos demo_* ficam sempre no MySQL local (o .env da API pode apontar para outra base de teste)
const DEMO_DB_HOST = process.env.DEMO_DB_HOST || '127.0.0.1';
const DEMO_DB_PORT = process.env.DEMO_DB_PORT || '3307';

const PREFIXO = process.env.DEMO_PREFIX || 'demo';

function gerar(codigo = 1, extra = {}) {
  return jwt.sign({ codigo: Number(codigo), ...extra }, process.env.SECRET);
}

// Primeiro token de aplicação ativo da base demo (copiado do catálogo parametro_api_sax)
async function tokenAplicacao() {
  const mysql = require('mysql2/promise');
  const con = await mysql.createConnection({
    host: DEMO_DB_HOST, port: DEMO_DB_PORT,
    user: process.env.DB_USER || process.env.DB_LOCAL_USER, password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : process.env.DB_LOCAL_PASSWORD,
  });
  try {
    const [linhas] = await con.query(`SELECT TOKEN FROM \`${PREFIXO}_principal\`.parametro_api_sax WHERE ATIVO = 'S' ORDER BY ID LIMIT 1`);
    return linhas.length ? linhas[0].TOKEN : null;
  } finally {
    await con.end();
  }
}

module.exports = { gerar, tokenAplicacao };
if (require.main === module) console.log(gerar(process.argv[2] || 1));
