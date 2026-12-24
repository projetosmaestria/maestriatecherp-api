/*
 * Planilhas Tagliari: toda rota exige login, inclusive o download, que leva nome, documento e telefone dos
 * proprietários dos veículos (antes ele respondia sem login).
 * Rodar: npx jest test/geral/tagliari_planilha_rotas.test.js
 */
const express = require('express');
const request = require('supertest');

jest.mock('../../middlewares/verificarjwt', () => jest.fn((req, res, next) => (req.headers['x-access-token'] === 'valido'
	? next() : res.status(401).json({ auth: false }))));
jest.mock('../../controllers/geral/tagliari_planilha', () => {
	const responder = () => jest.fn((req, res) => res.json({ ok: true, params: req.params }));
	return { index: responder(), read: responder(), update: responder(), upload: responder(), download: responder(), meses: responder() };
});

const controlador = require('../../controllers/geral/tagliari_planilha');
const app = express();
app.use('/tagliari_planilha', require('../../routes/geral/tagliari_planilha'));

beforeEach(() => jest.clearAllMocks());

describe('Planilhas Tagliari: rotas com login', () => {
	test.each([
		['get', '/planilha/2026-01-01.xlsx', 'download'],
		['get', '/planilha/2026-01-01.xlsx/3', 'download'],
		['post', '/planilha', 'upload'],
		['get', '/meses', 'meses'],
		['get', '/', 'index'],
		['get', '/CHASSI1', 'read'],
		['put', '/CHASSI1', 'update'],
	])('%s %s sem login: 401 e o controller não é chamado', async (metodo, rota, acao) => {
		const r = await request(app)[metodo](`/tagliari_planilha${rota}`);
		expect(r.status).toBe(401);
		expect(controlador[acao]).not.toHaveBeenCalled();
	});

	test('download com login chega ao controller com o mês e a sub-região', async () => {
		const r = await request(app).get('/tagliari_planilha/planilha/2026-01-01.xlsx/3').set('x-access-token', 'valido');
		expect(r.status).toBe(200);
		expect(r.body.params).toEqual({ filename: '2026-01-01.xlsx', subregiao_id: '3' });
	});
});
