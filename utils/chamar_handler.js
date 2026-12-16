/*
 * Executa o handler de outra tela com outro corpo, na mesma requisição (usuário, permissões, empresa e auditoria), e
 * devolve o que ele respondeu sem enviar ainda: { status, dados }. Usado pelas telas que geram documentos de outra
 * tela pela rotina dela (ex.: a Necessidade de compra e a Necessidade de compra para produção criam a cotação pelo
 * POST /cotacoes_compra), para valer a mesma validação, gravação e auditoria.
 *
 *   const { status, dados } = await chamar(require('../controllers/compra/cotacao_compra').criar, req, corpo);
 */
function chamar(handler, req, corpo) {
	return new Promise((resolve, reject) => {
		const original = req.body;
		req.body = corpo;
		let status = 200;
		const res = {
			status(s) { status = s; return this; },
			json(dados) { req.body = original; resolve({ status, dados }); return this; },
			send(dados) { req.body = original; resolve({ status, dados }); return this; },
		};
		Promise.resolve(handler(req, res)).catch((e) => { req.body = original; reject(e); });
	});
}

module.exports = { chamar };
