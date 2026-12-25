/*
 * Planilhas Tagliari: toda rota exige login, porque os dados levam nome, documento e telefone dos
 * proprietários dos veículos.
 * Rodar: npx jest test/geral/tagliari_planilha_rotas.test.js
 */
const express = require('express');
const request = require('supertest');

jest.mock('../../middlewares/verificarjwt', () => jest.fn((req, res, next) => (req.headers['x-access-token'] === 'valido'
	? next() : res.status(401).json({ auth: false }))));
jest.mock('../../controllers/geral/tagliari_planilha', () => {
	const responder = () => jest.fn((req, res) => res.json({ ok: true, params: req.params }));
	return { index: responder(), filtros: responder(), opcoes: responder(), read: responder(), update: responder(), updateLote: responder(), conferir: responder(), importar: responder() };
});

const controlador = require('../../controllers/geral/tagliari_planilha');
const app = express();
app.use('/tagliari_planilha', require('../../routes/geral/tagliari_planilha'));

beforeEach(() => jest.clearAllMocks());

describe('Planilhas Tagliari: rotas com login', () => {
	test.each([
		['get', '/', 'index'],
		['get', '/filtros', 'filtros'],
		['get', '/opcoes', 'opcoes'],
		['get', '/CHASSI1', 'read'],
		['post', '/importacao/previa', 'conferir'],
		['post', '/importacao', 'importar'],
		['put', '/lote', 'updateLote'],
		['put', '/CHASSI1', 'update'],
	])('%s %s sem login: 401 e o controller não é chamado', async (metodo, rota, acao) => {
		const r = await request(app)[metodo](`/tagliari_planilha${rota}`);
		expect(r.status).toBe(401);
		expect(controlador[acao]).not.toHaveBeenCalled();
	});

	test('com login, /lote não cai na rota do chassi', async () => {
		const r = await request(app).put('/tagliari_planilha/lote').set('x-access-token', 'valido');
		expect(r.status).toBe(200);
		expect(controlador.updateLote).toHaveBeenCalled();
		expect(controlador.update).not.toHaveBeenCalled();
	});
});
