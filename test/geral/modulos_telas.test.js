/*
 * Gancho das telas dos módulos contratados à parte (utils/modulos_telas.js): colunas escolhidas (grid_preferencia) e
 * filtro avançado salvo (filtro_salvo). Módulo fictício criado numa pasta temporária. Sem banco.
 * Rodar: npx jest test/geral/modulos_telas
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockConsultas = [];
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async (sql) => { mockConsultas.push(sql); return []; }) }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste', banco: (n) => `teste_${n}` }));

const instalados = require('../../utils/modulos_instalados');

let pasta;
const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (s) => { r.statusCode = s; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	return r;
};

beforeAll(() => {
	jest.spyOn(console, 'log').mockImplementation(() => {});
	jest.spyOn(console, 'error').mockImplementation(() => {});
	pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'modulos-telas-'));
	fs.mkdirSync(path.join(pasta, 'salao', 'api'), { recursive: true });
	fs.writeFileSync(path.join(pasta, 'salao', 'api', 'modulo.js'), `
		const colunas = { mesa: { rotulo: 'Mesa', tipo: 'numero', fixa: true, padrao: true, dado: 'numero' }, area: { rotulo: 'Área', tipo: 'texto', padrao: true, dado: 'area' }, tag: { rotulo: 'Etiqueta', tipo: 'texto', dado: 'tag' } };
		const campos = { numero: { rotulo: 'Número', grupo: 'Mesa', tipo: 'numero', sql: 'm.NUMERO' } };
		const permitido = async () => () => true;
		module.exports = {
			nome: 'salao',
			telas: {
				grid: () => ({ salao_mesas: () => ({ colunas, permitido }), produtos: () => ({ colunas: {}, permitido }), outro_x: 'não é função' }),
				filtros: { salao_mesas: () => ({ nome: 'Mesas', campos, permitido }) },
			},
		};`);
	process.env.MODULOS_DIR = pasta;
	instalados.recarregar();
});

afterAll(() => {
	delete process.env.MODULOS_DIR;
	instalados.recarregar();
	fs.rmSync(pasta, { recursive: true, force: true });
});

test('só entram as telas com o prefixo do módulo e definição em função', () => {
	const { telas } = require('../../utils/modulos_telas');
	expect(Object.keys(telas('grid'))).toEqual(['salao_mesas']);
	expect(Object.keys(telas('filtros'))).toEqual(['salao_mesas']);
	expect(telas('outro')).toEqual({});
});

test('sem módulos instalados não há telas a mais', () => {
	const { telas } = require('../../utils/modulos_telas');
	const antes = process.env.MODULOS_DIR;
	process.env.MODULOS_DIR = '';
	instalados.recarregar();
	expect(telas('grid')).toEqual({});
	process.env.MODULOS_DIR = antes;
	instalados.recarregar();
});

test('GET /grid_preferencia/salao_mesas devolve o catálogo do módulo', async () => {
	let controller;
	jest.isolateModules(() => { controller = require('../../controllers/geral/grid_preferencia'); });
	const res = resposta();
	await controller.read({ params: { tela: 'salao_mesas' }, userId: 1 }, res);
	expect(res.statusCode).toBe(200);
	expect(res.corpo.colunas.map((c) => c.coluna)).toEqual(['mesa', 'area', 'tag']);
	expect(res.corpo.padrao).toEqual(['mesa', 'area']);
	expect(res.corpo.escolhidas).toBeNull();
	expect(mockConsultas.some((s) => s.includes('configuracao_grid_usuario'))).toBe(true);
});

test('tela desconhecida continua 404', async () => {
	let controller;
	jest.isolateModules(() => { controller = require('../../controllers/geral/grid_preferencia'); });
	const r404 = resposta();
	await controller.read({ params: { tela: 'salao_inexistente' }, userId: 1 }, r404);
	expect(r404.statusCode).toBe(404);
});

test('filtro_salvo aceita a tela do módulo e valida pelo catálogo dela', async () => {
	let controller;
	jest.isolateModules(() => { controller = require('../../controllers/geral/filtro_salvo'); });
	const res = resposta();
	await controller.create({ body: { tela: 'salao_mesas', nome: 'x', definicao: { op: 'E', itens: [{ campo: 'inexistente', operador: 'igual', valor: 1 }] } }, userId: 1 }, res);
	expect(res.statusCode).toBe(422);
	expect(res.corpo.erros.join(' ')).toMatch(/Campo de filtro desconhecido/);
	const semTela = resposta();
	await controller.create({ body: { tela: 'salao_outra', nome: 'x', definicao: {} }, userId: 1 }, semTela);
	expect(semTela.statusCode).toBe(422);
	expect(semTela.corpo.message).toBe('Tela sem filtros avançados.');
});
