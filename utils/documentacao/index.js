/*
 * Páginas da documentação (JSON gerados por npm run doc):
 *   /doc                              todos os endpoints
 *   /doc/integracao                   só o que um token de integração pode chamar
 *   /doc/integracao/collection.json   a mesma lista, como collection do Postman
 *
 * É o Swagger UI com cabeçalho, índice de assuntos, busca e textos em português: pagina.css e pagina.js, nesta pasta.
 */
const fs = require('fs');
const path = require('path');
const swaggerUi = require('swagger-ui-express');
const { montarCollection } = require('./postman');

const METODOS = ['get', 'post', 'put', 'patch', 'delete'];
const WIKI = 'https://www.xkeysti.com.br/wiki/saxweb-api-para-integracoes/';
const ler = (arquivo) => fs.readFileSync(path.join(__dirname, arquivo), 'utf8');

/** Assuntos (tags) com a quantidade de endpoints, para o índice lateral. */
function assuntos(doc) {
	const total = new Map((doc.tags || []).map((t) => [t.name, 0]));
	for (const ops of Object.values(doc.paths)) {
		for (const metodo of METODOS) {
			((ops[metodo] && ops[metodo].tags) || []).forEach((t) => total.set(t, (total.get(t) || 0) + 1));
		}
	}
	return [...total].map(([nome, quantidade]) => ({ nome, quantidade }));
}

/* Executada no navegador: a busca padrão do Swagger UI só olha o nome do assunto, e diferencia maiúsculas. */
/* istanbul ignore next */
function filtrarOperacoes(porAssunto, texto) {
	const limpar = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
	const palavras = limpar(texto).split(/\s+/).filter(Boolean);
	return porAssunto.map((assunto, nome) => assunto.set('operations', assunto.get('operations').filter((op) => {
		const alvo = limpar([nome, op.get('method'), op.get('path'), op.getIn(['operation', 'summary']), op.getIn(['operation', 'description'])].join(' '));
		return palavras.every((p) => alvo.includes(p));
	}))).filter((assunto) => assunto.get('operations').size > 0);
}

function pagina(doc, { titulo, atual, links }) {
	// Sem "schemes" o teste pela página usa o protocolo em que ela foi aberta (a lista começava sempre em https)
	const { schemes, ...servido } = doc;
	const dados = JSON.stringify({ titulo, atual, links, assuntos: assuntos(doc) }).replace(/</g, '\\u003c');
	const opcoes = {
		customSiteTitle: titulo,
		customCss: ler('pagina.css'),
		customJsStr: `window.DOC_SAX = ${dados};\n${ler('pagina.js')}`,
		swaggerOptions: {
			docExpansion: 'none', filter: true, layout: 'BaseLayout', defaultModelsExpandDepth: -1,
			plugins: [{ fn: { opsFilter: filtrarOperacoes } }],
		},
	};
	return [swaggerUi.serveFiles(servido, opcoes), swaggerUi.setup(servido, opcoes)];
}

/** Endereço em que a API foi chamada (atrás de proxy, o protocolo vem no x-forwarded-proto). */
function enderecoDaApi(req) {
	const encaminhado = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
	const protocolo = ['http', 'https'].includes(encaminhado) ? encaminhado : req.protocol;
	return `${protocolo}://${req.get('host')}`;
}

function montar(app, { integracao, completa }) {
	app.get('/doc/integracao/collection.json', (req, res) => {
		res.set('Cache-Control', 'no-store');
		res.attachment('saxweb-api-integracoes.postman_collection.json');
		res.json(montarCollection(integracao, enderecoDaApi(req)));
	});
	app.use('/doc/integracao', ...pagina(integracao, {
		titulo: 'MaestriaTech - API para integrações',
		atual: 'integracao',
		// Relativo a /doc/integracao/: continua valendo quando a API é publicada numa subpasta
		links: [
			{ texto: 'Guia na wiki', url: WIKI, externo: true },
			{ texto: 'Baixar collection', url: 'collection.json', principal: true, dica: 'Collection do Postman com todos os endpoints desta página' },
		],
	}));
	app.use('/doc', ...pagina(completa, {
		titulo: 'MaestriaTech - API',
		atual: 'completa',
		links: [{ texto: 'Guia na wiki', url: WIKI, externo: true }],
	}));
}

module.exports = { montar, filtrarOperacoes };
