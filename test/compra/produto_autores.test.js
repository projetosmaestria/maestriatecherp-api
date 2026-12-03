/*
 * Autores do produto (módulo Editora): autores_edicao_produto (PRODUTO_ID, AUTOR_ID, COMISSAO), como a aba Edição >
 * Autores do CadProdutos.pas do desktop — o autor é um fornecedor e tem o % de comissão de direitos autorais.
 * Sem banco: as consultas são respondidas pelo mock conforme o SQL.
 * Rodar: npx jest test/compra/produto_autores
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
	test('fornecedor inexistente, comissão fora de 0 a 100 e autor repetido', async () => {
		responder([[/FROM cad_forn WHERE CODIGO = :autor/, (sql, o) => (o.replacements.autor === 7 ? [{ codigo: 7 }] : [])]]);
		const problemas = [];
		await vinculos.montarAutores([{ autor: 7, comissao: 10 }, { autor: 99, comissao: 5 }, { autor: 7, comissao: 120 }], [], problemas);
		expect(problemas).toEqual([
			'Autor 2: escolha o autor (cadastro de fornecedores)',
			'Autor 3: comissão entre 0 e 100%',
			'O autor 7 aparece mais de uma vez',
			'A soma das comissões dos autores (135,00%) passa de 100%',
		]);
	});
	test('autor já gravado não é conferido de novo; só a comissão mudou', async () => {
		responder([]);
		const problemas = [];
		const r = await vinculos.montarAutores([{ autor: 7, comissao: '12.5' }], [{ autor: 7, comissao: 10 }], problemas);
		expect(problemas).toEqual([]);
		expect(r).toEqual({ autores: [{ autor: 7, comissao: 12.5 }], mudou: true });
		expect(publico.query).not.toHaveBeenCalled();
	});
	test('mesma lista: não regrava', async () => {
		const r = await vinculos.montarAutores([{ autor: 7, comissao: 10 }], [{ autor: 7, comissao: 10.001 }], []);
		expect(r.mudou).toBe(false);
	});
	test('sem a lista no corpo: mantém o que está gravado', async () => {
		expect(await vinculos.montarAutores(undefined, [{ autor: 7, comissao: 10 }], [])).toEqual({ autores: null, mudou: false });
	});
});

describe('leitura e gravação', () => {
	test('regrava a lista inteira do produto, como o desktop', async () => {
		responder([]);
		await vinculos.gravarAutores(5, [{ autor: 7, comissao: 10 }, { autor: 8, comissao: 2.5 }], 'T');
		const chamadas = publico.query.mock.calls.map(([sql, o]) => [sql, o.replacements]);
		expect(chamadas[0]).toEqual(['DELETE FROM autores_edicao_produto WHERE PRODUTO_ID = :produto', { produto: 5 }]);
		expect(chamadas[1][1]).toEqual({ autor: 7, comissao: 10, produto: 5 });
		expect(chamadas[2][1]).toEqual({ autor: 8, comissao: 2.5, produto: 5 });
	});
	test('base sem a tabela: lista vazia e exclusão sem erro', async () => {
		const erro = Object.assign(new Error('Table not found'), { original: { code: 'ER_NO_SUCH_TABLE' } });
		publico.query.mockRejectedValue(erro);
		expect(await vinculos.lerAutores(5)).toEqual([]);
		await expect(vinculos.apagarAutores(5)).resolves.toBeUndefined();
	});
	test('histórico legível: código, nome e comissão', () => {
		const log = interno.paraLog({ tipo: 8, unidades: [], precos: [], beneficios: [], fornecedores: [], autores: [{ autor: 7, nome_fantasia: 'Ana Souza', comissao: 10 }] });
		expect(log.autores).toBe('7 - Ana Souza (10,00%)');
	});
});

describe('colunas e filtro avançado só com a Editora', () => {
	test('com o módulo: autor e comissão nos dois catálogos', async () => {
		responder([]);
		const campos = await filtros.camposCompletos();
		const colunas = await filtros.colunasCompletas();
		expect(Object.keys(campos)).toEqual(expect.arrayContaining(['autor_produto', 'comissao_autores']));
		expect(Object.keys(colunas)).toEqual(expect.arrayContaining(['autores_produto', 'comissao_autores']));
		expect(campos.autor_produto.emLista('1, 2')).toContain('ap.AUTOR_ID IN (1, 2)');
	});
	test('sem o módulo: nada da Editora', async () => {
		responder([]);
		modulos.ativo.mockResolvedValue(false);
		expect(Object.keys(await filtros.camposCompletos())).not.toContain('autor_produto');
		expect(Object.keys(await filtros.colunasCompletas())).not.toContain('autores_produto');
	});
});
