// Variáveis da API no teste dourado (setupFiles do jest.dourado.config.js), definidas ANTES de carregar o serviço: o
// dotenv não sobrescreve o que já está no ambiente, então o cálculo lê sempre os bancos demo_* do MySQL local
// (DEMO_DB_HOST/DEMO_DB_PORT, padrão 127.0.0.1:3307, container mysql56), com uma empresa só e sem rotinas agendadas,
// mesmo que o .env aponte para a engepad ou para outro servidor. Credenciais (DB_USER/DB_PASSWORD) e SECRET vêm do .env.
const path = require('path');

const host = process.env.DEMO_DB_HOST || '127.0.0.1';
if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`O teste dourado só roda no MySQL local do demo (DEMO_DB_HOST=${host}).`);
if (process.env.DEMO_PREFIX && process.env.DEMO_PREFIX !== 'demo') throw new Error('O teste dourado só roda nos bancos demo_* (DEMO_PREFIX).');

process.env.NODE_ENV = 'test';
process.env.SAX_SEM_CRON = '1';
process.env.MULTI_EMPRESA = 'N';
process.env.DB_HOST = host;
process.env.DB_PORT = process.env.DEMO_DB_PORT || '3307';
process.env.DB_PREFIX = 'demo';
process.env.COD_HASHED = '0';
for (const v of ['PLUGZAPI_INSTANCIA', 'PLUGZAPI_TOKEN', 'PLUGZAPI_CLIENT_TOKEN', 'PLUGZAPI_TEST']) if (process.env[v] === undefined) process.env[v] = '';
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
