/*
 * Cadastros > Veículos > Motoristas (controllers/geral/motorista.js e motorista_filtros.js), sem banco: uso só pelas
 * pesagens (CT-e e lote de pedidos guardam colaboradores, não motoristas), exclusão em uso (409, nada excluído),
 * 403 sem 1000.02/.03/.04, 422 do cadastro, filtro avançado inválido (422), contagem, colunas escolhidas e catálogos.
 * Motorista não pertence a uma empresa: não há caso de filial não liberada.
 * Rodar: npx jest test/geral/motorista.test.js
 */

jest.mock('../../databases/sq_principal', () => ({ transaction: jest.fn(async (fn) => fn('trx')), query: jest.fn(async () => [{ qtd: 0 }]) }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), escape: (v) => `'${String(v).replace(/'/g, "''")}'` }));
jest.mock('../../models/geral/motorista', () => ({
	findOne: jest.fn(), findAll: jest.fn(async () => []), count: jest.fn(async () => 0), create: jest.fn(), destroy: jest.fn(async () => 1),
}));
jest.mock('../../models/geral/motorista_veiculo', () => ({ findAll: jest.fn(async () => []), destroy: jest.fn(async () => 0), bulkCreate: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const principal = require('../../databases/sq_principal');
const Motorista = require('../../models/geral/motorista');
const controller = require('../../controllers/geral/motorista');
const filtros = require('../../controllers/geral/motorista_filtros');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.send = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const registro = (extra = {}) => {
	const r = { id: 4, nome: 'Motorista Fictício', cpf: '529.982.247-25', cnh: '12345678901', categoria: 'D', validade: '2030-01-01', data_cadastro: '2026-01-01', ...extra };
	r.get = () => ({ ...r, get: undefined, update: undefined });
	r.update = jest.fn(async (d) => Object.assign(r, d));
	return r;
};

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	Motorista.findOne.mockResolvedValue(registro());
	principal.query.mockResolvedValue([{ qtd: 0 }]);
});

describe('Exclusão', () => {
	test('motorista com pesagem: 409 citando as pesagens e nada é excluído', async () => {
		principal.query.mockImplementation(async (sql) => (/cad_pesagem/.test(sql) ? [{ qtd: 2 }] : [{ qtd: 0 }]));
		const res = await pedir(controller.delete, { params: { id: '4,5' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/pesagens \(2\)/);
		expect(Motorista.destroy).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('CT-e e lote de pedidos não contam: o motorista deles é um colaborador', async () => {
		await pedir(controller.delete, { params: { id: '4' } });
		const sqls = principal.query.mock.calls.map(([sql]) => sql).join(' ');
		expect(sqls).not.toMatch(/cad_cte|lotes_ped/);
		expect(Motorista.destroy).toHaveBeenCalled();
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_motorista', acao: 'E' }));
	});

	test('sem a permissão Excluir (1000.04): 403 e nada é excluído', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '1000.04');
		const res = await pedir(controller.delete, { params: { id: '4' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/1000 - Motoristas/);
		expect(Motorista.destroy).not.toHaveBeenCalled();
	});
});

describe('Cadastro', () => {
	test('sem Novo (1000.02) ou Alterar (1000.03): 403', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		expect((await pedir(controller.create, { body: { nome: 'X' } })).statusCode).toBe(403);
		expect((await pedir(controller.update, { params: { id: 4 }, body: { nome: 'X' } })).statusCode).toBe(403);
		expect(Motorista.create).not.toHaveBeenCalled();
	});

	test('campos inválidos: 422 com todos os problemas de uma vez', async () => {
		const res = await pedir(controller.create, { body: { nome: '', cpf: '111', cnh: '12', categoria: 'Z' } });
		expect(res.statusCode).toBe(422);
		for (const p of ['Informe o nome', 'CPF inválido', 'CNH inválida', 'Categoria da CNH inválida', 'validade']) expect(res.corpo.message).toMatch(p);
	});
});

describe('Listagem', () => {
	test('filtro avançado com campo fora do catálogo: 422', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: 1 }] });
		expect((await pedir(controller.index, { query: { avancado } })).statusCode).toBe(422);
	});

	test('somente_total devolve só a contagem', async () => {
		Motorista.count.mockResolvedValue(3);
		const res = await pedir(controller.index, { query: { somente_total: '1' } });
		expect(res.corpo).toEqual({ total: 3 });
		expect(Motorista.findAll).not.toHaveBeenCalled();
	});

	test('filtro avançado válido e colunas escolhidas entram na consulta', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'situacao_cnh', operador: 'em', valor: ['V'] }] });
		await pedir(controller.index, { query: { avancado, colunas: 'nome,placas,pesagens', limit: '25' } });
		const opcoes = Motorista.findAll.mock.calls[0][0];
		expect(opcoes.attributes.include.map((a) => a[1])).toEqual(['qtd_veiculos', 'col_placas', 'col_pesagens']);
		expect(JSON.stringify(opcoes.where)).toBeDefined();
	});

	test('catálogos: Motorista é coluna fixa e os campos cobrem o cadastro inteiro', () => {
		expect(filtros.colunas().nome.fixa).toBe(true);
		const campos = Object.keys(filtros.campos());
		for (const c of ['nome', 'cpf', 'cnh', 'categoria', 'validade', 'situacao_cnh', 'veiculos', 'placa', 'pesagens', 'data_cadastro']) expect(campos).toContain(c);
	});
});
