/*
 * Testes do cadastro de garantias (services/geral/garantia.js), sem banco: validação (descrição obrigatória,
 * maiúsculas, tamanho, repetida), exclusão tudo ou nada com os usos em produtos e grades, busca por palavras
 * e o aviso de banco sem a tabela garantia.
 * Rodar: npx jest test/geral/garantia
 */
jest.mock('../../models/geral/garantia', () => ({
	create: jest.fn(async (dados) => ({ codigo: 10, ...dados })),
	update: jest.fn(async () => [1]),
	destroy: jest.fn(async () => 1),
	count: jest.fn(async () => 0),
	findAll: jest.fn(async () => []),
}));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0' }));

const { Op } = require('sequelize');
const Garantia = require('../../models/geral/garantia');
const publico = require('../../databases/sq_publico');
const garantias = require('../../services/geral/garantia');

/** Respostas do banco: a primeira regra cujo padrão casa com o SQL. */
let regras = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	jest.clearAllMocks();
	publico.query.mockImplementation(async (sql, opcoes) => {
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = regra[1];
		if (resposta instanceof Error) throw resposta;
		return typeof resposta === 'function' ? resposta(opcoes.replacements) : resposta;
	});
});

const erroDeTabela = (code, mensagem = code) => Object.assign(new Error(mensagem), { original: { code } });
const prepararGarantias = (lista) => quando(/FROM garantia WHERE ID = :codigo/, (r) => lista.filter((g) => g.codigo === r.codigo));

describe('leitura dos dados', () => {
	test('tira espaços das pontas e grava como foi digitado (sem forçar maiúsculas)', () => {
		const { dados, problemas } = garantias.lerDados({ descricao: '  12 meses pelo Fabricante ' });
		expect(dados).toEqual({ descricao: '12 meses pelo Fabricante' });
		expect(problemas).toEqual([]);
	});

	test('descrição obrigatória e com até 255 caracteres', () => {
		expect(garantias.lerDados({ descricao: '   ' }).problemas).toEqual(['Informe a descrição.']);
		expect(garantias.lerDados({}).problemas).toEqual(['Informe a descrição.']);
		expect(garantias.lerDados({ descricao: 'x'.repeat(garantias.TAMANHO_DESCRICAO + 1) }).problemas[0]).toMatch('até 255 caracteres');
	});
});

describe('validação no banco', () => {
	test('descrição repetida é recusada (ignorando o próprio registro)', async () => {
		quando(/FROM garantia WHERE UPPER\(TRIM\(DESCRICAO\)\) = :descricao/, (r) => (r.codigo === 7 ? [] : [{ codigo: 7 }]));
		await expect(garantias.validar({ descricao: '1 ano' })).rejects.toMatchObject({ tipo: 'invalido', detalhes: { erros: ['A garantia "1 ano" já foi cadastrada (código 7).'] } });
		await expect(garantias.validar({ descricao: '1 ano' }, 7)).resolves.toEqual({ descricao: '1 ano' });
	});

	test('a repetição não diferencia maiúsculas de minúsculas', async () => {
		quando(/FROM garantia WHERE UPPER/, (r) => { expect(r.descricao).toBe('6 MESES'); return []; });
		await garantias.validar({ descricao: '6 meses' });
	});
});

describe('exclusão', () => {
	test('garantia em uso: nada é excluído e a resposta lista os usos', async () => {
		prepararGarantias([{ codigo: 1, descricao: '1 ANO' }, { codigo: 2, descricao: '2 ANOS' }]);
		quando(/FROM cad_prod WHERE GARANTIA_ID IN/, [{ codigo: 2, qtd: 1500 }]);
		quando(/FROM grades WHERE GARANTIA_ID IN/, [{ codigo: 2, qtd: 3 }]);
		await expect(garantias.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso',
			detalhes: { bloqueados: [{ codigo: 2, descricao: '2 ANOS', usos: ['1.500 produto(s)', '3 grade(s)'] }] },
		});
		expect(Garantia.destroy).not.toHaveBeenCalled();
	});

	test('código inexistente: nada é excluído', async () => {
		prepararGarantias([{ codigo: 1, descricao: '1 ANO' }]);
		await expect(garantias.excluir('1,5')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(Garantia.destroy).not.toHaveBeenCalled();
	});

	test('sem uso: exclui todas de uma vez; banco sem a coluna nas grades não impede', async () => {
		prepararGarantias([{ codigo: 1, descricao: '1 ANO' }, { codigo: 2, descricao: '2 ANOS' }]);
		quando(/FROM grades/, erroDeTabela('ER_BAD_FIELD_ERROR'));
		const excluidas = await garantias.excluir('1,2,2');
		expect(excluidas.map((g) => g.descricao)).toEqual(['1 ANO', '2 ANOS']);
		expect(Garantia.destroy).toHaveBeenCalledWith({ where: { codigo: { [Op.in]: [1, 2] } } });
	});
});

describe('banco sem a tabela garantia', () => {
	test('vira aviso sem_tabela', async () => {
		quando(/FROM garantia WHERE ID/, erroDeTabela('ER_NO_SUCH_TABLE', "Table 'cli_publico.garantia' doesn't exist"));
		await expect(garantias.ler(1)).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('outra tabela ausente não é confundida', async () => {
		quando(/FROM garantia WHERE ID/, erroDeTabela('ER_NO_SUCH_TABLE', "Table 'cli_publico.cad_prod' doesn't exist"));
		await expect(garantias.ler(1)).rejects.not.toBeInstanceOf(garantias.ErroGarantia);
	});
});

describe('listagem', () => {
	test('busca: todas as palavras na descrição, ou o código', async () => {
		await garantias.listar({ texto: '12' }, { permitido: () => true });
		const busca = Garantia.count.mock.calls[0][0].where[Op.and][0][Op.or];
		expect(busca[0][Op.and]).toEqual([{ descricao: { [Op.like]: '%12%' } }]);
		expect(busca[1]).toEqual({ codigo: 12 });
	});

	test('filtro avançado inválido vira erro de validação (422)', async () => {
		await expect(garantias.listar({ avancado: '{"op":"E","itens":[{"campo":"inexistente","operador":"igual","valor":1}]}' }, { permitido: () => true }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});
});
