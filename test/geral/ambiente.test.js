/*
 * Testes do cadastro de ambientes (services/geral/ambiente.js), sem banco: validação (descrição obrigatória,
 * tamanho, repetida sem diferenciar maiúsculas), setor do estoque, exclusão tudo ou nada com os usos e a busca
 * por palavras como o desktop (VENDAS/Ambientes.pas).
 * Rodar: npx jest test/geral/ambiente
 */
jest.mock('../../models/geral/ambiente', () => ({
	create: jest.fn(async (dados) => ({ codigo: 10, ...dados })),
	update: jest.fn(async () => [1]),
	destroy: jest.fn(async () => 1),
	count: jest.fn(async () => 0),
	findAll: jest.fn(async () => []),
}));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0' }));

const { Op } = require('sequelize');
const Ambiente = require('../../models/geral/ambiente');
const publico = require('../../databases/sq_publico');
const ambientes = require('../../services/geral/ambiente');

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

const AMBIENTE = (codigo, descricao, extra = {}) => ({ codigo, descricao, setor_estoque_id: 0, setor_nome: null, ...extra });
const erroDeTabela = (code) => Object.assign(new Error(code), { original: { code } });

describe('leitura dos dados', () => {
	test('tira espaços das pontas e mantém maiúsculas/minúsculas como digitado', () => {
		const { dados, problemas } = ambientes.lerDados({ descricao: '  Sala de Estar ', setor_estoque_id: '3' });
		expect(dados).toEqual({ descricao: 'Sala de Estar', setor_estoque_id: 3 });
		expect(problemas).toEqual([]);
	});

	test('sem setor grava 0, como o desktop; aceita o setor como objeto da busca', () => {
		expect(ambientes.lerDados({ descricao: 'Cozinha' }).dados.setor_estoque_id).toBe(0);
		expect(ambientes.lerDados({ descricao: 'Cozinha', setor_estoque_id: { codigo: 4 } }).dados.setor_estoque_id).toBe(4);
	});

	test('descrição obrigatória e com até 100 caracteres', () => {
		expect(ambientes.lerDados({ descricao: '   ' }).problemas).toEqual(['Informe a descrição.']);
		expect(ambientes.lerDados({ descricao: 'x'.repeat(ambientes.TAMANHO_DESCRICAO + 1) }).problemas[0]).toMatch('até 100 caracteres');
	});
});

describe('validação no banco', () => {
	test('descrição repetida é recusada (comparação sem maiúsculas, ignorando o próprio registro)', async () => {
		quando(/FROM ambientes WHERE UPPER\(TRIM\(DESCRICAO\)\)/, (r) => (r.codigo === 7 ? [] : [{ codigo: 7 }]));
		await expect(ambientes.validar({ descricao: 'sala' })).rejects.toMatchObject({ tipo: 'invalido', detalhes: { erros: ['Já existe o ambiente "sala" (código 7).'] } });
		await expect(ambientes.validar({ descricao: 'sala' }, 7)).resolves.toEqual({ descricao: 'sala', setor_estoque_id: 0 });
	});

	test('setor do estoque precisa existir e estar ativo', async () => {
		quando(/FROM dp_principal\.setores WHERE CODIGO = :setor/, (r) => ({ 2: [{ ativo: 'S' }], 3: [{ ativo: 'N' }] }[r.setor] || []));
		await expect(ambientes.validar({ descricao: 'Sala', setor_estoque_id: 2 })).resolves.toMatchObject({ setor_estoque_id: 2 });
		await expect(ambientes.validar({ descricao: 'Sala', setor_estoque_id: 3 })).rejects.toThrow('está inativo');
		await expect(ambientes.validar({ descricao: 'Sala', setor_estoque_id: 9 })).rejects.toThrow('Setor do estoque 9 não encontrado');
	});

	test('lista todos os problemas de uma vez', async () => {
		await expect(ambientes.validar({ descricao: '', setor_estoque_id: 9 })).rejects.toMatchObject({ detalhes: { erros: ['Informe a descrição.', 'Setor do estoque 9 não encontrado.'] } });
	});
});

describe('exclusão', () => {
	const prepararAmbientes = (lista) => quando(/FROM ambientes a LEFT JOIN/, (r) => lista.filter((a) => a.codigo === r.codigo));

	test('ambiente em uso: nada é excluído e a resposta lista os usos', async () => {
		prepararAmbientes([AMBIENTE(1, 'Sala'), AMBIENTE(2, 'Cozinha')]);
		quando(/FROM dp_principal\.pro_orca WHERE AMBIENTE IN/, [{ codigo: 2, qtd: 1500 }]);
		await expect(ambientes.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso',
			detalhes: { bloqueados: [{ codigo: 2, descricao: 'Cozinha', usos: ['1.500 item(ns) de orçamento'] }] },
		});
		expect(Ambiente.destroy).not.toHaveBeenCalled();
	});

	test('código inexistente: nada é excluído', async () => {
		prepararAmbientes([AMBIENTE(1, 'Sala')]);
		await expect(ambientes.excluir('1,5')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(Ambiente.destroy).not.toHaveBeenCalled();
	});

	test('sem uso: exclui todos de uma vez; base sem o banco de produção não impede', async () => {
		prepararAmbientes([AMBIENTE(1, 'Sala'), AMBIENTE(2, 'Cozinha')]);
		quando(/FROM dp_producao\.ped_prod/, erroDeTabela('ER_BAD_DB_ERROR'));
		const excluidos = await ambientes.excluir('1,2,2');
		expect(excluidos.map((a) => a.descricao)).toEqual(['Sala', 'Cozinha']);
		expect(Ambiente.destroy).toHaveBeenCalledWith({ where: { codigo: { [Op.in]: [1, 2] } } });
	});
});

describe('listagem', () => {
	test('busca como o desktop: todas as palavras na descrição, ou o código', async () => {
		await ambientes.listar({ texto: 'sala estar' }, { permitido: () => true });
		const where = Ambiente.count.mock.calls[0][0].where[Op.and][0][Op.or];
		expect(where[0][Op.and]).toEqual([{ descricao: { [Op.like]: '%sala%' } }, { descricao: { [Op.like]: '%estar%' } }]);
		expect(where).toHaveLength(1);
	});

	test('filtro avançado inválido vira erro de validação (422)', async () => {
		await expect(ambientes.listar({ avancado: '{"op":"E","itens":[{"campo":"inexistente","operador":"igual","valor":1}]}' }, { permitido: () => true }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});
});
