/*
 * Collection do Postman (v2.1) montada a partir do swagger_integracao.json, na hora do download em
 * /doc/integracao/collection.json: não há arquivo próprio no repositório, então ela nunca fica diferente da documentação.
 *
 * Nenhuma credencial vai no arquivo: o token de integração e o acesso são variáveis vazias, preenchidas por quem importa.
 */
const METODOS = ['get', 'post', 'put', 'patch', 'delete'];
const LOGIN = '/auth/integracao';
const CABECALHOS_DE_ACESSO = ['x-access-token', 'token-api-sax', 'x-empresa', 'authorization'];

const chave = (nome, valor) => ({
	type: 'apikey',
	apikey: [
		{ key: 'key', value: nome, type: 'string' },
		{ key: 'value', value: valor, type: 'string' },
		{ key: 'in', value: 'header', type: 'string' },
	],
});

const SEGURANCA = {
	tokenApiSax: () => chave('token-api-sax', '{{token_integracao}}'),
	basicAuth: () => ({
		type: 'basic',
		basic: [
			{ key: 'username', value: '{{usuario_basic}}', type: 'string' },
			{ key: 'password', value: '{{senha_basic}}', type: 'string' },
		],
	}),
};

/** Descrição em HTML, com os links da própria API (/doc) apontando para o servidor. */
const descricao = (html, baseUrl) => ({
	content: String(html || '').replace(/href="\//g, `href="${baseUrl}/`),
	type: 'text/html',
});

/** Exemplo do corpo pelo schema; o "any" do swagger-autogen não é um valor e sai vazio. */
function exemplo(schema) {
	if (!schema || typeof schema !== 'object') return '';
	if (schema.example !== undefined) return schema.example === 'any' ? '' : schema.example;
	if (schema.type === 'object' || schema.properties) {
		return Object.fromEntries(Object.entries(schema.properties || {}).map(([nome, s]) => [nome, exemplo(s)]));
	}
	if (schema.type === 'array') return schema.items ? [exemplo(schema.items)] : [];
	if (schema.type === 'number' || schema.type === 'integer') return 0;
	if (schema.type === 'boolean') return false;
	return '';
}

function montarUrl(caminho, parametros) {
	// "${lista}" é rota montada em laço (colaborador.js), que o gerador lê como texto: também é um valor a preencher
	const partes = caminho.split('/').filter(Boolean).map((p) => p.replace(/^\$?\{([^}]+)\}$/, ':$1').replace(/\{([^}]+)\}/g, '{{$1}}'));
	const url = { raw: `{{base_url}}/${partes.join('/')}`, host: ['{{base_url}}'], path: partes };
	const variaveis = partes.filter((p) => p.startsWith(':')).map((p) => {
		const doc = parametros.find((x) => x.in === 'path' && x.name === p.slice(1));
		return { key: p.slice(1), value: '', ...(doc && doc.description ? { description: doc.description } : {}) };
	});
	if (variaveis.length) url.variable = variaveis;
	// Filtros desmarcados: quem usa marca só os que quer enviar
	const filtros = parametros.filter((p) => p.in === 'query')
		.map((p) => ({ key: p.name, value: '', disabled: !p.required, ...(p.description ? { description: p.description } : {}) }));
	if (filtros.length) url.query = filtros;
	const enviados = filtros.filter((f) => !f.disabled);
	if (enviados.length) url.raw += `?${enviados.map((f) => `${f.key}=`).join('&')}`;
	return url;
}

function montarRequisicao(caminho, metodo, op, baseUrl) {
	const parametros = op.parameters || [];
	const ehLogin = caminho.replace(/\/$/, '') === LOGIN;
	const request = {
		method: metodo.toUpperCase(),
		header: parametros.filter((p) => p.in === 'header' && !CABECALHOS_DE_ACESSO.includes(p.name.toLowerCase()))
			.map((p) => ({ key: p.name, value: '', disabled: !p.required })),
		url: montarUrl(caminho, parametros),
		description: descricao(op.description, baseUrl),
	};
	const esquema = Object.keys((op.security && op.security[0]) || {})[0];
	if (SEGURANCA[esquema]) request.auth = SEGURANCA[esquema]();

	const corpo = parametros.find((p) => p.in === 'body');
	const campos = parametros.filter((p) => p.in === 'formData');
	if (ehLogin) {
		// O token vai no cabeçalho (auth acima), sem repetir no corpo
		request.header.push({ key: 'x-empresa', value: '{{cnpj}}' });
	} else if (corpo) {
		request.header.push({ key: 'Content-Type', value: 'application/json' });
		request.body = { mode: 'raw', raw: JSON.stringify(exemplo(corpo.schema), null, 2), options: { raw: { language: 'json' } } };
	} else if (campos.length) {
		request.body = {
			mode: 'formdata',
			formdata: campos.map((c) => (c.type === 'file' ? { key: c.name, type: 'file', src: [] } : { key: c.name, type: 'text', value: '' })),
		};
	}

	const item = { name: ehLogin ? op.summary : `${metodo.toUpperCase()} ${caminho}`, request, response: [] };
	if (ehLogin) {
		item.event = [{
			listen: 'test',
			script: {
				type: 'text/javascript',
				exec: [
					'// Guarda o acesso de 1 hora na variável usada por todas as outras requisições',
					'const resposta = pm.response.json();',
					"if (resposta.token) pm.collectionVariables.set('acesso', resposta.token);",
				],
			},
		}];
	}
	return item;
}

const COMO_USAR = `<h3>Como usar esta collection</h3>
<ol>
<li>Na aba <b>Variables</b> da collection, confira <code>base_url</code> (endereço da API) e preencha <code>token_integracao</code> e <code>cnpj</code> (só números, quando a API atende várias empresas).</li>
<li>Envie a requisição da pasta <b>Autenticação</b>: o acesso de 1 hora fica guardado em <code>acesso</code> e as outras requisições já o usam.</li>
<li>Quando a API responder 401 <code>sessao_expirada</code>, envie a autenticação de novo.</li>
</ol>
<p>Os filtros das consultas vêm desmarcados: marque os que quiser enviar. Não compartilhe a collection com o token preenchido.</p>`;

function montarCollection(doc, baseUrl) {
	const pastas = new Map((doc.tags || []).map((t) => [t.name, []]));
	for (const [caminho, ops] of Object.entries(doc.paths)) {
		for (const metodo of METODOS) {
			const op = ops[metodo];
			if (!op) continue;
			const pasta = (op.tags && op.tags[0]) || 'Outros';
			if (!pastas.has(pasta)) pastas.set(pasta, []);
			pastas.get(pasta).push(montarRequisicao(caminho, metodo, op, baseUrl));
		}
	}
	return {
		info: {
			name: doc.info.title,
			description: descricao(`${COMO_USAR}${doc.info.description}`, baseUrl),
			schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
		},
		auth: chave('x-access-token', '{{acesso}}'),
		variable: [
			{ key: 'base_url', value: baseUrl },
			...['token_integracao', 'cnpj', 'acesso', 'usuario_basic', 'senha_basic'].map((key) => ({ key, value: '' })),
		],
		item: [...pastas].filter(([, item]) => item.length).map(([name, item]) => ({ name, item })),
	};
}

module.exports = { montarCollection };
