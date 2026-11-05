/*
 * Testes do cadastro de detalhamentos GNRe (services/geral/detalhamento_gnre.js), sem banco: validação
 * (UF, código e descrição obrigatórios, tamanhos), código repetido só na mesma UF, exclusão tudo ou nada
 * com os usos (guias e parâmetros por estado), banco sem as tabelas e busca.
 * Rodar: npx jest test/geral/detalhamento_gnre
 */
jest.mock('../../models/geral/detalhamento_gnre', () => ({
	create: jest.fn(async (dados) => ({ codigo: 10, ...dados })),
	update: jest.fn(async () => [1]),
	destroy: jest.fn(async () => 1),
	count: jest.fn(async () => 0),
	findAll: jest.fn(async () => []),
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const { Op } = require('sequelize');
const DetalhamentoGnre = require('../../models/geral/detalhamento_gnre');
const principal = require('../../databases/sq_principal');
const detalhamentos = require('../../services/geral/detalhamento_gnre');

let regras = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const TABELAS = ['detalhamentos_gnre', 'gnre', 'parametro_gnre_padrao_estado'];
beforeEach(() => {
	regras = [];
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}, sql) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE/, (r, sql) => (TABELAS.some((t) => sql.includes(`'${t}'`)) ? [{ t: 1 }] : []));
});

const DETALHAMENTO = (codigo, uf, codigoGnre) => ({ codigo, uf, codigo_gnre: codigoGnre, descricao: `DETALHAMENTO ${codigoGnre}` });
const prepararDetalhamentos = (lista) => quando(/FROM detalhamentos_gnre WHERE ID = :codigo/, (r) => lista.filter((d) => d.codigo === r.codigo));
const semTabela = (tabela) => quando(new RegExp(`SHOW TABLES LIKE '${tabela}'`), []);

describe('leitura dos dados', () => {
	test('código em maiúsculas e campos limpos', () => {
		const { dados, problemas } = detalhamentos.lerDados({ uf: 'pr', codigo_gnre: ' ab12 ', descricao: ' ICMS ST ' });
		expect(problemas).toEqual([]);
		expect(dados).toEqual({ uf: 'PR', codigo_gnre: 'AB12', descricao: 'ICMS ST' });
	});

	test('UF, código e descrição obrigatórios; tamanhos', () => {
		expect(detalhamentos.lerDados({ uf: 'XX' }).problemas).toEqual(['Escolha a UF.', 'Informe o código do detalhamento.', 'Informe a descrição.']);
		const { problemas } = detalhamentos.lerDados({ uf: 'SP', codigo_gnre: 'x'.repeat(11), descricao: 'y'.repeat(201) });
		expect(problemas).toEqual(['O código deve ter até 10 caracteres.', 'A descrição deve ter até 200 caracteres.']);
	});
});

describe('validação no banco', () => {
	test('código repetido só na mesma UF (ignorando o próprio registro)', async () => {
		quando(/FROM detalhamentos_gnre WHERE UF = :uf AND UPPER\(TRIM\(CODIGO\)\) = :codigo/, (r) => (r.uf === 'PR' && r.atual !== 4 ? [{ codigo: 4 }] : []));
		await expect(detalhamentos.validar({ uf: 'PR', codigo_gnre: '55', descricao: 'X' })).rejects.toThrow('Já existe o detalhamento 55 em PR (código interno 4).');
		await expect(detalhamentos.validar({ uf: 'SP', codigo_gnre: '55', descricao: 'X' })).resolves.toMatchObject({ uf: 'SP' });
		await expect(detalhamentos.validar({ uf: 'PR', codigo_gnre: '55', descricao: 'X' }, 4)).resolves.toMatchObject({ uf: 'PR' });
	});

	test('banco sem a tabela: aviso em vez de erro', async () => {
		semTabela('detalhamentos_gnre');
		await expect(detalhamentos.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
		await expect(detalhamentos.incluir({ uf: 'PR', codigo_gnre: '1', descricao: 'X' })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});
});

describe('exclusão', () => {
	test('em guias e parâmetros: nada é excluído e a resposta lista os usos', async () => {
		prepararDetalhamentos([DETALHAMENTO(1, 'PR', '55'), DETALHAMENTO(2, 'SP', '10')]);
		quando(/FROM gnre WHERE DETALHAMENTO_GNRE_ID IN/, [{ codigo: 1, qtd: 12 }]);
		quando(/FROM parametro_gnre_padrao_estado WHERE/, [{ codigo: 1, qtd: 2 }]);
		await expect(detalhamentos.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso', detalhes: { bloqueados: [{ codigo: 1, descricao: 'PR 55 - DETALHAMENTO 55', usos: ['12 guia(s) GNRe', '2 parâmetro(s) GNRe por estado'] }] },
		});
		expect(DetalhamentoGnre.destroy).not.toHaveBeenCalled();
	});

	test('banco sem as tabelas de uso: exclui sem consultá-las', async () => {
		prepararDetalhamentos([DETALHAMENTO(1, 'PR', '55')]);
		semTabela('gnre');
		semTabela('parametro_gnre_padrao_estado');
		await detalhamentos.excluir('1');
		expect(principal.query.mock.calls.some(([sql]) => /FROM gnre WHERE/.test(sql))).toBe(false);
		expect(DetalhamentoGnre.destroy).toHaveBeenCalledWith({ where: { codigo: { [Op.in]: [1] } } });
	});

	test('código inexistente: nada é excluído', async () => {
		prepararDetalhamentos([DETALHAMENTO(1, 'PR', '55')]);
		await expect(detalhamentos.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(DetalhamentoGnre.destroy).not.toHaveBeenCalled();
	});
});

describe('listagem', () => {
	test('filtra a UF e busca na descrição ou no código', async () => {
		await detalhamentos.listar({ uf: 'pr', texto: 'icms' }, { permitido: () => true });
		const where = DetalhamentoGnre.count.mock.calls[0][0].where[Op.and];
		expect(where[0]).toEqual({ uf: 'PR' });
		expect(where[1][Op.or][0][Op.and][0][Op.or]).toEqual([{ descricao: { [Op.like]: '%icms%' } }, { codigo_gnre: { [Op.like]: '%icms%' } }]);
	});

	test('sem a tabela de guias, a coluna de uso vira 0', async () => {
		semTabela('gnre');
		await detalhamentos.listar({ colunas: 'guias' }, { permitido: () => true });
		expect(DetalhamentoGnre.findAll.mock.calls[0][0].attributes.include[0][0].val).toBe('0');
	});
});
