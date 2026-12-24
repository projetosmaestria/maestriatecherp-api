// Gera o token de conexão do assistente de IA (servidor MCP, POST /mcp) para um colaborador da base demo.
// Só para testar no demo (MULTI_EMPRESA=N): sem empresa no token, uma API com várias empresas o recusa. Vale 8 horas.
//
// Uso: node demo/token_mcp.js [codigo=1]   -> imprime o token (Authorization: Bearer <token>)
// A API demo precisa de MCP_LIGADO=S e MCP_TOKEN_API (o token de aplicação do demo): ver docs/mcp/decisoes.md
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
process.env.MULTI_EMPRESA = 'N';
const { emitirConexao } = require('../mcp/acesso');

console.log(emitirConexao({ codigo: process.argv[2] || 1 }, 8 * 3600));
