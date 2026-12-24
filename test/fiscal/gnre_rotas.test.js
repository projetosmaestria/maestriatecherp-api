/*
 * Rotas da guia GNRE: cada endereço chega ao handler certo (num texto comum '(\d+)' perde a barra e a rota nunca casa).
 * Rodar: npx jest test/fiscal/gnre_rotas
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../middlewares/verificarjwt', () => (req, res, next) => next());
jest.mock('../../controllers/fiscal/gnre', () => {
	const eco = (nome) => (req, res) => res.json({ nome, params: req.params });
	return { abrir: eco('abrir'), gerar: eco('gerar'), alterar: eco('alterar'), transmitir: eco('transmitir'), consultar: eco('consultar'), imprimir: eco('imprimir'), parametros: eco('parametros'), gravarParametros: eco('gravarParametros'),
		conferirLote: eco('conferirLote'), divergenciasLote: eco('divergenciasLote'), transmitirLote: eco('transmitirLote'), consultarLote: eco('consultarLote'), oferta: eco('oferta') };
});

const express = require('express');
const http = require('http');

let servidor;
beforeAll((pronto) => {
	const app = express();
	app.use('/faturamentos', require('../../routes/financeiro/faturamentos'));
	app.use('/faturamentos', require('../../routes/fiscal/gnre_faturamento'));
	app.use('/gnre', require('../../routes/fiscal/gnre'));
	servidor = app.listen(0, '127.0.0.1', pronto);
});
afterAll((pronto) => { servidor.close(pronto); });

const chamar = (method, path) => new Promise((ok, erro) => {
	http.request({ host: '127.0.0.1', port: servidor.address().port, method, path }, (r) => {
		let t = '';
		r.on('data', (d) => { t += d; });
		r.on('end', () => ok({ status: r.statusCode, corpo: r.statusCode === 200 ? JSON.parse(t) : t }));
	}).on('error', erro).end();
});

test.each([
	['GET', '/faturamentos/15/gnre', 'abrir', { id: '15' }],
	['POST', '/faturamentos/15/gnre', 'gerar', { id: '15' }],
	['PUT', '/faturamentos/15/gnre/9', 'alterar', { id: '15', guia: '9' }],
	['POST', '/faturamentos/15/gnre/9/transmitir', 'transmitir', { id: '15', guia: '9' }],
	['POST', '/faturamentos/15/gnre/9/consultar', 'consultar', { id: '15', guia: '9' }],
	['GET', '/faturamentos/15/gnre/9/pdf', 'imprimir', { id: '15', guia: '9' }],
	['GET', '/gnre/lote?notas=1', 'conferirLote', {}],
	['GET', '/gnre/lote/divergencias', 'divergenciasLote', {}],
	['POST', '/gnre/lote/15/9/transmitir', 'transmitirLote', { id: '15', guia: '9' }],
	['POST', '/gnre/lote/15/9/consultar', 'consultarLote', { id: '15', guia: '9' }],
	['GET', '/gnre/oferta?notas=1', 'oferta', {}],
	['GET', '/gnre/parametros/1', 'parametros', { filial: '1' }],
	['PUT', '/gnre/parametros/1', 'gravarParametros', { filial: '1' }],
])('%s %s', async (metodo, caminho, nome, params) => {
	expect(await chamar(metodo, caminho)).toEqual({ status: 200, corpo: { nome, params } });
});
