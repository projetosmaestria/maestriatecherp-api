/*
 * Testes do cadastro de grupos de serviços (services/compras/grupo_servico.js), sem banco: validação (nome
 * obrigatório, tamanho, repetido sem diferenciar maiúsculas), data de cadastro na inclusão, exclusão tudo ou nada
 * com os usos (serviços, transações e regras "por grupos de serviços") e a busca por palavras como o desktop.
 * Rodar: npx jest test/compra/grupo_servico
 */
jest.mock('../../models/compra/grupo_servico', () => ({
	create: jest.fn(async (dados) => ({ codigo: 10, ...dados })),
	update: jest.fn(async () => [1]),
	destroy: jest.fn(async () => 1),
	count: jest.fn(async () => 0),
	findAll: jest.fn(async () => []),
}));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0' }));

const { Op } = require('sequelize');
const GrupoServico = require('../../models/compra/grupo_servico');
const publico = require('../../databases/sq_publico');
const grupos = require('../../services/compras/grupo_servico');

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

const GRUPO = (codigo, nome) => ({ codigo, nome, data_cadastro: '2026-01-02', qtd_servicos: 0 });
const erroDeTabela = (code) => Object.assign(new Error(code), { original: { code } });
const prepararGrupos = (lista) => quando(/FROM cad_sgru g WHERE g\.CODIGO = :codigo/, (r) => lista.filter((g) => g.codigo === r.codigo));

describe('validação', () => {
	test('nome obrigatório, sem espaços nas pontas e mantido como digitado', async () => {
		await expect(grupos.validar({ nome: '  Frete Expresso ' })).resolves.toEqual({ nome: 'Frete Expresso' });
		expect(grupos.lerDados({ nome: ' ' }).problemas).toEqual(['Informe o nome.']);
	});

	test('até 50 caracteres', () => {
		expect(grupos.lerDados({ nome: 'x'.repeat(grupos.TAMANHO_NOME + 1) }).problemas[0]).toMatch('até 50 caracteres');
	});

	test('nome repetido é recusado sem diferenciar maiúsculas, ignorando o próprio registro', async () => {
		quando(/FROM cad_sgru WHERE UPPER\(TRIM\(NOME\)\)/, (r) => (r.codigo === 4 ? [] : [{ codigo: 4 }]));
		await expect(grupos.validar({ nome: 'frete' })).rejects.toMatchObject({ tipo: 'invalido', detalhes: { erros: ['Já existe o grupo "frete" (código 4).'] } });
		await expect(grupos.validar({ nome: 'frete' }, 4)).resolves.toEqual({ nome: 'frete' });
	});
});

describe('inclusão', () => {
	test('grava a data de cadastro de hoje', async () => {
		prepararGrupos([GRUPO(10, 'Frete')]);
		await grupos.incluir({ nome: 'Frete' });
		expect(GrupoServico.create).toHaveBeenCalledWith({ nome: 'Frete', data_cadastro: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
	});
});

describe('exclusão', () => {
	test('grupo usado em serviços e em regra de ISSQN por grupo: nada é excluído e a resposta lista os usos', async () => {
		prepararGrupos([GRUPO(1, 'Terceiros'), GRUPO(2, 'Frete')]);
		quando(/FROM cad_serv WHERE GRUPO IN/, [{ codigo: 2, qtd: 3 }]);
		quando(/itens_regra_issqn I JOIN dp_publico\.regras_issqn R[\s\S]*SUBAPLIC_SERV = 'G'/, [{ codigo: 2, qtd: 1 }]);
		await expect(grupos.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso',
			detalhes: { bloqueados: [{ codigo: 2, nome: 'Frete', usos: ['3 serviço(s)', '1 regra(s) de ISSQN'] }] },
		});
		expect(GrupoServico.destroy).not.toHaveBeenCalled();
	});

	test('regras de comissão e liberação ficam no banco principal e só contam itens de serviço', async () => {
		prepararGrupos([GRUPO(1, 'Terceiros')]);
		await grupos.excluir('1');
		const sqls = publico.query.mock.calls.map(([sql]) => sql);
		expect(sqls.find((s) => s.includes('itens_regra_comis'))).toMatch(/dp_principal\.itens_regra_comis[\s\S]*I\.TIPO = 'S'/);
		expect(sqls.find((s) => s.includes('itens_regra_liberacao'))).toMatch(/dp_principal\.itens_regra_liberacao/);
		expect(sqls.find((s) => s.includes('itens_regra_cfop'))).toMatch(/I\.PROD_SERV = 'S'/);
	});

	test('grupo de cotação sem cadastro ou de categoria da avaliação de fornecedores também bloqueia', async () => {
		prepararGrupos([GRUPO(1, 'Terceiros')]);
		quando(/dp_principal\.cotacao_item_sem_cadastro WHERE TIPO = 'S'/, [{ codigo: 1, qtd: 2 }]);
		quando(/dp_principal\.fornecedor_avaliacao_categoria_grupo WHERE TIPO = 'S'/, [{ codigo: 1, qtd: 1 }]);
		await expect(grupos.excluir('1')).rejects.toMatchObject({
			tipo: 'em_uso',
			detalhes: { bloqueados: [{ codigo: 1, usos: ['2 item(ns) sem cadastro em cotações', '1 categoria(s) da avaliação de fornecedores'] }] },
		});
	});

	test('código inexistente: nada é excluído', async () => {
		prepararGrupos([GRUPO(1, 'Terceiros')]);
		await expect(grupos.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(GrupoServico.destroy).not.toHaveBeenCalled();
	});

	test('sem uso: exclui todos de uma vez; tabela de regra que o cliente não tem não impede', async () => {
		prepararGrupos([GRUPO(1, 'Terceiros'), GRUPO(2, 'Frete')]);
		quando(/itens_regra_liberacao/, erroDeTabela('ER_NO_SUCH_TABLE'));
		const excluidos = await grupos.excluir('2,1,1');
		expect(excluidos.map((g) => g.nome)).toEqual(['Frete', 'Terceiros']);
		expect(GrupoServico.destroy).toHaveBeenCalledWith({ where: { codigo: { [Op.in]: [2, 1] } } });
	});
});

describe('listagem', () => {
	test('busca como o desktop: todas as palavras no nome, ou o código', async () => {
		await grupos.listar({ texto: 'obra 3' }, { permitido: () => true });
		const busca = GrupoServico.count.mock.calls[0][0].where[Op.and][0][Op.or];
		expect(busca[0][Op.and]).toEqual([{ nome: { [Op.like]: '%obra%' } }, { nome: { [Op.like]: '%3%' } }]);
	});
});
