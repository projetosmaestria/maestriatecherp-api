// Conecta um assistente de IA de teste (servidor MCP, POST /mcp) a um colaborador da base demo e imprime o acesso.
// Grava uma conexão "Cliente de teste" já ativa, sem passar pela tela de autorização. Só para o demo (MULTI_EMPRESA=N): a
// empresa precisa estar com "Permitir assistentes de IA" ligado e o colaborador com a 1073.01. Vale 8 horas.
//
// Uso: node demo/token_mcp.js [codigo=1]   -> imprime o acesso (Authorization: Bearer <acesso>)
// A API demo precisa das variáveis MCP_* (docs/mcp/decisoes.md).
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');
process.env.MULTI_EMPRESA = 'N';
const { emitirConexao } = require('../mcp/acesso');

(async () => {
	const con = await mysql.createConnection({
		host: process.env.DEMO_DB_HOST || '127.0.0.1', port: process.env.DEMO_DB_PORT || '3307', user: process.env.DB_USER, password: process.env.DB_PASSWORD,
	});
	const em = (dias) => new Date(Date.now() + dias * 86400000).toLocaleString('sv-SE');
	const [r] = await con.query(`INSERT INTO \`${process.env.DEMO_PREFIX || 'demo'}_principal\`.assistente_conexao
		(COLABORADOR_ID, ASSISTENTE, SITUACAO, CLIENTE_HASH, RETORNO, DESAFIO, DATA_AUTORIZACAO, VALIDADE, ULTIMO_USO, RENOVACAO) VALUES (?, 'TESTE', 'ATIVA', '-', '-', '-', ?, ?, ?, 1)`,
	[Number(process.argv[2]) || 1, em(0), em(1), em(0)]);
	await con.end();
	console.log(emitirConexao({ id: r.insertId }, 8 * 3600));
})().catch((e) => { console.error(e.message); process.exit(1); });
