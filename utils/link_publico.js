const crypto = require('crypto');

/*
 * Rotas sem login que só o front do SAX Web chama, pelo servidor (página do fornecedor na cotação de compra,
 * controllers/compra/cotacao_publica.js, e portal do cliente do projeto, controllers/geral/projeto_portal_publico.js).
 * O navegador do visitante nunca fala com a API: o front decifra o código do link e manda
 *   x-chave-front          chave compartilhada (LINK_PUBLICO_CHAVE_FRONT no .env dos dois lados), comparada em tempo
 *                          constante; sem ela configurada (mín. 32 caracteres) ou diferente, nada é atendido (403)
 *   x-ip-visitante         IP do visitante (limites, registro de acesso e auditoria)
 *   x-navegador-visitante  user-agent do visitante (registro de acesso, truncado)
 *
 *   router.use(linkPublico.chaveFront({ rotulo: 'Portal do cliente', maxCorpo: () => 200 * 1024 }))
 */

const digest = (v) => crypto.createHash('sha256').update(String(v || ''), 'utf8').digest();

/**
 * Middleware: confere a chave do front, fixa req.ipVisitante / req.navegadorVisitante (e o x-forwarded-for lido pela
 * auditoria) e recusa corpo maior que maxCorpo(req) (413 com mensagem413(maximo)).
 */
function chaveFront({ rotulo = 'Link público', maxCorpo = () => 200 * 1024, mensagem413 = () => 'Conteúdo grande demais.' } = {}) {
	return function (req, res, next) {
		const esperada = String(process.env.LINK_PUBLICO_CHAVE_FRONT || '');
		const recebida = String(req.headers['x-chave-front'] || '');
		const ok = esperada.length >= 32 && recebida.length > 0 && crypto.timingSafeEqual(digest(esperada), digest(recebida));
		if (!ok) {
			if (esperada.length < 32) console.error(`[${rotulo}] LINK_PUBLICO_CHAVE_FRONT não configurada (mín. 32 caracteres): rota desligada.`);
			return res.status(403).json({ message: 'Acesso negado.' });
		}
		const ip = String(req.headers['x-ip-visitante'] || '').trim();
		req.ipVisitante = /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : String(req.ip || '').replace(/^::ffff:/, '');
		req.navegadorVisitante = String(req.headers['x-navegador-visitante'] || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255);
		// A auditoria lê o IP de x-forwarded-for
		req.headers['x-forwarded-for'] = req.ipVisitante;
		const maximo = maxCorpo(req);
		if (Number(req.headers['content-length'] || 0) > maximo) return res.status(413).json({ message: mensagem413(maximo) });
		next();
	};
}

module.exports = { chaveFront, digest };
