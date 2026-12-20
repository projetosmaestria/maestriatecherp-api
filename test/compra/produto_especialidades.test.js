/*
 * Especialidades do produto (módulo Editora): produto_especialidade (PRODUTO_ID, ESPECIALIDADE_ID), como a aba
 * Especialidades do CadProdutos.pas do desktop no modo Editora — a lista vem de Editora > Cadastro > Especialidades.
 * Sem banco: as consultas são respondidas pelo mock conforme o SQL.
 * Rodar: npx jest test/compra/produto_especialidades
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../services/precos', () => ({}));
jest.mock('../../services/estoque/movimento', () => ({}));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/parametros_cliente', () => ({ sistema: jest.fn(async () => ({})), empresaDoLogin: jest.fn(async () => null) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => true) }));
jest.mock('../../utils/extensoes_produto', () => ({
	camposFiltro: jest.fn(async () => ({})), colunasGrid: jest.fn(async () => ({})), rotulos: () => ({}), paraLog: () => {},
}));

const publico = require('../../databases/sq_publico');
const modulos = require('../../utils/modulos_cliente');
const vinculos = require('../../controllers/compra/produto_vinculos');
const { interno } = require('../../controllers/compra/produto_cadastro');
const filtros = require('../../controllers/compra/produto_filtros');

function responder(regras) {
	publico.query.mockImplementation(async (sql, opcoes) => {
		for (const [padrao, resposta] of regras) if (padrao.test(sql)) return typeof resposta === 'function' ? resposta(sql, opcoes) : resposta;
		return [];
	});
}

beforeEach(() => {
	publico.query.mockReset();
	modulos.ativo.mockReset();
	modulos.ativo.mockResolvedValue(true);
});

describe('validação da lista da tela', () => {
	test('especialidade inexistente, linha sem escolha e especialidade repetida', async () => {
		responder([[/FROM especialidades WHERE ID IN/, [{ codigo: 3 }]]]);
		const problemas = [];
		const r = await vinculos.montarEspecialidades([3, { codigo: 9 }, 0, { especialidade_id: 3 }], [], problemas);
		expect(problemas).toEqual([
			'Especialidades: escolha a especialidade em todas as linhas',
			'Especialidades: a mesma especialidade está na lista mais de uma vez',
			'Especialidade 9 não encontrada',
		]);
		expect(r.especialidades).toEqual([3, 9]);
	});
	test('mesma lista na mesma ordem: não regrava; ordem ou itens diferentes: regrava', async () => {
		responder([[/FROM especialidades WHERE ID IN/, [{ codigo: 3 }, { codigo: 4 }]]]);
		expect((await vinculos.montarEspecialidades([3, 4], [{ codigo: 3 }, { codigo: 4 }], [])).mudou).toBe(false);
		expect((await vinculos.montarEspecialidades([4, 3], [{ codigo: 3 }, { codigo: 4 }], [])).mudou).toBe(true);
		expect((await vinculos.montarEspecialidades([], [{ codigo: 3 }], [])).mudou).toBe(true);
	});
	test('sem a lista no corpo: mantém o que está gravado', async () => {
		expect(await vinculos.montarEspecialidades(undefined, [{ codigo: 3 }], [])).toEqual({ especialidades: null, mudou: false });
	});
});

describe('leitura e gravação', () => {
	test('regrava a lista inteira do produto, como o desktop', async () => {
		responder([]);
		await vinculos.gravarEspecialidades(5, [3, 4], 'T');
		const chamadas = publico.query.mock.calls.map(([sql, o]) => [sql, o.replacements]);
		expect(chamadas[0]).toEqual(['DELETE FROM produto_especialidade WHERE PRODUTO_ID = :produto', { produto: 5 }]);
		expect(chamadas[1][1]).toEqual({ produto: 5, especialidade: 3 });
		expect(chamadas[2][1]).toEqual({ produto: 5, especialidade: 4 });
	});
	test('base sem a tabela: lista vazia e exclusão sem erro', async () => {
		const erro = Object.assign(new Error('Table not found'), { original: { code: 'ER_NO_SUCH_TABLE' } });
		publico.query.mockRejectedValue(erro);
		expect(await vinculos.lerEspecialidades(5)).toEqual([]);
		await expect(vinculos.apagarEspecialidades(5)).resolves.toBeUndefined();
	});
	test('histórico legível: código, descrição e especificação', () => {
		const log = interno.paraLog({ tipo: 8, unidades: [], precos: [], beneficios: [], fornecedores: [], autores: [], especialidades: [{ codigo: 3, descricao: 'Medicina', especificacao: 'Cardiologia' }] });
		expect(log.especialidades).toBe('3 - Medicina (Cardiologia)');
	});
});

describe('coluna e filtro avançado só com a Editora', () => {
	test('com o módulo: especialidade no filtro e na grid', async () => {
		responder([]);
		const campos = await filtros.camposCompletos();
		const colunas = await filtros.colunasCompletas();
		expect(Object.keys(campos)).toContain('especialidade_produto');
		expect(Object.keys(colunas)).toContain('especialidades_produto');
		expect(campos.especialidade_produto.emLista('1, 2')).toContain('pe.ESPECIALIDADE_ID IN (1, 2)');
	});
	test('sem o módulo: nada da Editora', async () => {
		responder([]);
		modulos.ativo.mockResolvedValue(false);
		expect(Object.keys(await filtros.camposCompletos())).not.toContain('especialidade_produto');
		expect(Object.keys(await filtros.colunasCompletas())).not.toContain('especialidades_produto');
	});
});
