// Variáveis da API nos testes de integração (setupFiles do jest.integracao.config.js), definidas ANTES de carregar o
// app: o dotenv não sobrescreve o que já está no ambiente, então a API usa o banco único itbaixa_* (MULTI_EMPRESA=N)
// no MySQL de teste, sem rotinas agendadas e sem abrir porta (NODE_ENV=test: supertest chama o app em processo).
const { config } = require('./banco/conexao');

const c = config();
process.env.NODE_ENV = 'test';
process.env.SAX_SEM_CRON = '1';
process.env.MULTI_EMPRESA = 'N';
process.env.DB_HOST = c.host;
process.env.DB_PORT = String(c.port);
process.env.DB_USER = c.user;
process.env.DB_PASSWORD = c.password || '';
process.env.DB_PREFIX = c.prefixo;
process.env.DB_POOL_MAX = process.env.DB_POOL_MAX_INTEGRACAO || '10';
process.env.COD_HASHED = '0';
for (const v of ['PLUGZAPI_INSTANCIA', 'PLUGZAPI_TOKEN', 'PLUGZAPI_CLIENT_TOKEN', 'PLUGZAPI_TEST']) if (process.env[v] === undefined) process.env[v] = '';
if (!process.env.SECRET) process.env.SECRET = 'segredo-dos-testes-de-integracao';
