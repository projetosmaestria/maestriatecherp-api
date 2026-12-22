const express = require('express');
const request = require('supertest');
const integracao = require('../../swagger_integracao.json');
const { montar } = require('../../utils/documentacao');

const completa = { swagger: '2.0', info: { title: 'Completa' }, tags: [{ name: 'Geral' }], paths: { '/so_na_completa': { get: { tags: ['Geral'], responses: {} } } } };
const METODOS = ['get', 'post', 'put', 'patch', 'delete'];

describe('Documentação da API: páginas e collection do Postman', () => {
	const app = express();
	montar(app, { integracao, completa });
	let resposta; let collection; let itens;

	beforeAll(async () => {
		resposta = await request(app).get('/doc/integracao/collection.json').set('Host', 'api.exemplo.com.br').set('X-Forwarded-Proto', 'https');
		collection = resposta.body;
		itens = collection.item.flatMap((pasta) => pasta.item);
	});

	test('baixa como arquivo, no formato v2.1, com o endereço da API', () => {
		expect(resposta.status).toBe(200);
		expect(resposta.headers['content-disposition']).toContain('saxweb-api-integracoes.postman_collection.json');
		expect(collection.info.schema).toContain('v2.1.0');
		expect(collection.variable.find((v) => v.key === 'base_url').value).toBe('https://api.exemplo.com.br');
	});

	test('tem todos os endpoints da documentação de integração', () => {
		const esperados = Object.entries(integracao.paths).flatMap(([caminho, ops]) => METODOS.filter((m) => ops[m])
			.map((m) => `${m.toUpperCase()} /${caminho.split('/').filter(Boolean).join('/').replace(/\$?\{([^}]+)\}/g, ':$1')}`));
		const obtidos = itens.map((i) => `${i.request.method} /${i.request.url.path.join('/')}`);
		expect(obtidos.sort()).toEqual(esperados.sort());
	});

	test('não leva credencial: só o endereço vem preenchido', () => {
		expect(collection.variable.filter((v) => v.value).map((v) => v.key)).toEqual(['base_url']);
		expect(JSON.stringify(collection)).not.toMatch(/eyJ[\w-]+\.[\w-]+\./);
	});

	test('a autenticação usa o token de integração e guarda o acesso; as demais herdam o acesso', () => {
		const login = itens.find((i) => i.request.url.path.join('/') === 'auth/integracao');
		expect(login.request.auth.apikey.map((a) => a.value)).toEqual(['token-api-sax', '{{token_integracao}}', 'header']);
		expect(login.event[0].script.exec.join('\n')).toContain("set('acesso'");
		expect(collection.auth.apikey.map((a) => a.value)).toEqual(['x-access-token', '{{acesso}}', 'header']);
		expect(itens.find((i) => i.name === 'GET /cliente/{id}/resumo').request.auth).toBeUndefined();
	});

	test('filtros opcionais desmarcados e corpo em JSON válido, sem o "any" do gerador', () => {
		itens.forEach((i) => {
			if (i.request.body && i.request.body.mode === 'raw') {
				expect(() => JSON.parse(i.request.body.raw)).not.toThrow();
				expect(i.request.body.raw).not.toContain('"any"');
			}
		});
		const lista = itens.find((i) => /^GET \/cliente\/?$/.test(i.name));
		expect(lista.request.url.query.every((q) => q.disabled)).toBe(true);
	});

	test('cada página carrega a sua lista, e só a de integração oferece a collection', async () => {
		const paginaIntegracao = await request(app).get('/doc/integracao/');
		const paginaCompleta = await request(app).get('/doc/');
		expect(paginaIntegracao.text).toContain('"url":"collection.json"');
		expect(paginaCompleta.text).not.toContain('"url":"collection.json"');
		const listaIntegracao = (await request(app).get('/doc/integracao/swagger-ui-init.js')).text;
		const listaCompleta = (await request(app).get('/doc/swagger-ui-init.js')).text;
		expect(listaIntegracao).not.toContain('/so_na_completa');
		expect(listaCompleta).toContain('/so_na_completa');
		expect(listaCompleta).toContain('function filtrarOperacoes');
	});
});
