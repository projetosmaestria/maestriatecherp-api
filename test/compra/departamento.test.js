/*
 * Compras > Cadastros > Departamentos (controllers/compra/departamento.js e departamento_filtros.js), sem banco:
 * filtro avançado inválido (422), contagem, colunas escolhidas, catálogos e exclusão em uso (409, nada excluído).
 * Departamento não pertence a uma empresa: não há caso de filial não liberada.
 * Rodar: npx jest test/compra/departamento.test.js
 */

jest.mock('../../databases/sq_principal', () => ({ escape: (v) => `'${String(v).replace(/'/g, "''")}'` }));
jest.mock('../../models/compra/departamento', () => ({
	findOne: jest.fn(), findAll: jest.fn(async () => []), count: jest.fn(async () => 0), create: jest.fn(), destroy: jest.fn(async () => 1),
}));
jest.mock('../../services/integracao/xkeychat_vinculos', () => ({ lerDepartamento: jest.fn(async () => ''), gravarDepartamento: jest.fn() }));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []), referenciaBloqueada: () => null, PRINCIPAL: 'teste_principal' }));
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

const usos = require('../../utils/usos');
const Departamento = require('../../models/compra/departamento');
const controller = require('../../controllers/compra/departamento');
const filtros = require('../../controllers/compra/departamento_filtros');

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

beforeEach(() => jest.clearAllMocks());

describe('Listagem', () => {
	test('filtro avançado com campo fora do catálogo: 422', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: 1 }] });
		expect((await pedir(controller.index, { query: { avancado } })).statusCode).toBe(422);
		expect(Departamento.findAll).not.toHaveBeenCalled();
	});

	test('somente_total devolve só a contagem', async () => {
		Departamento.count.mockResolvedValue(5);
		const res = await pedir(controller.index, { query: { somente_total: '1' } });
		expect(res.corpo).toEqual({ total: 5 });
		expect(Departamento.findAll).not.toHaveBeenCalled();
	});

	test('filtro avançado válido e colunas escolhidas entram na consulta', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'tarefas', operador: 'maior', valor: 0 }] });
		await pedir(controller.index, { query: { avancado, colunas: 'descricao,tarefas,xkeychat', limit: '25' } });
		const opcoes = Departamento.findAll.mock.calls[0][0];
		const extras = opcoes.attributes.filter((a) => Array.isArray(a)).map((a) => a[1]);
		expect(extras).toEqual(['qtd_colaboradores', 'col_tarefas', 'col_xkeychat']);
		expect(require("util").inspect(opcoes.where, { depth: 8 })).toMatch(/crm_tarefa/);
	});

	test('sem avancado e sem colunas a resposta é a de sempre (buscas de outras telas)', async () => {
		await pedir(controller.index, { query: { texto: 'com', limit: '10' } });
		const extras = Departamento.findAll.mock.calls[0][0].attributes.filter((a) => Array.isArray(a)).map((a) => a[1]);
		expect(extras).toEqual(['qtd_colaboradores']);
	});

	test('catálogos: Departamento é coluna fixa e os campos cobrem cadastro e usos', () => {
		expect(filtros.colunas().descricao.fixa).toBe(true);
		const campos = Object.keys(filtros.campos());
		for (const c of ['descricao', 'codigo', 'ativo', 'cor_definida', 'xkeychat', 'data_cadastro', 'colaboradores', 'colaborador', 'tarefas', 'lotes', 'metas']) expect(campos).toContain(c);
	});
});

describe('Exclusão', () => {
	test('departamento em uso: 409 e nenhum é excluído', async () => {
		const d = { codigo: 4, descricao: 'Comercial', get: (c) => (c ? 4 : { codigo: 4, descricao: 'Comercial', ativo: 'S' }) };
		Departamento.findAll.mockResolvedValue([d]);
		usos.emUso.mockResolvedValue(['colaborador(es) (2)']);
		const res = await pedir(controller.delete, { params: { id: '4' } });
		expect(res.statusCode).toBe(409);
		expect(Departamento.destroy).not.toHaveBeenCalled();
	});
});
