const oauth = require('./oauth');

/*
 * Lado da API do cliente com servidor próprio: atende o assistente pela API central (mcp/central.js). Fica sempre montado,
 * sem nenhuma variável no .env: sem uma conexão autorizada pelo colaborador, com o parâmetro da empresa e a permissão, tudo
 * responde 401. Os acessos são assinados e conferidos aqui.
 *
 *   /mcp/remoto             as consultas (o mesmo servidor do /mcp)
 *   POST /mcp/remoto/token     troca do código e renovação
 *   POST /mcp/remoto/cancelar  { token }: o assistente se desconectou
 */
function montar(app, autenticar, atender) {
	app.post('/mcp/remoto/token', oauth.rota(async (req, res) => {
		const b = req.body || {};
		if (!oauth.TROCAS.includes(b.grant_type)) return oauth.erroOAuth(res, 400, 'unsupported_grant_type', 'Tipo de troca não aceito.');
		oauth.responderTroca(res, await oauth.trocar(b, { remoto: true }));
	}));
	app.post('/mcp/remoto/cancelar', oauth.rota(async (req, res) => {
		await oauth.desconectar(String((req.body && req.body.token) || ''), { remoto: true });
		res.status(200).json({});
	}));
	app.all('/mcp/remoto', autenticar, atender);
}

module.exports = { montar };
