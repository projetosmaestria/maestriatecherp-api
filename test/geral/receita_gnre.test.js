/*
 * Testes do cadastro de receitas GNRe (services/geral/receita_gnre.js, regras em tabela_uf_gnre.js), sem banco:
 * validação (UF, código e descrição obrigatórios, maiúsculas, tamanhos), código repetido só na mesma UF, exclusão
 * tudo ou nada com os usos (guias e parâmetros por estado), banco sem as tabelas e busca.
 * Rodar: npx jest test/geral/receita_gnre
 */
jest.mock('../../models/geral/receita_gnre', () => ({
	create: jest.fn(async (dados) => ({ codigo: 10, ...dados })),
	update: jest.fn(async () => [1]),
	destroy: jest.fn(async () => 1),
	count: jest.fn(async () => 0),
	findAll: jest.fn(async () => []),
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const { Op } = require('sequelize');
const ReceitaGnre = require('../../models/geral/receita_gnre');
const principal = require('../../databases/sq_principal');
const receitas = require('../../services/geral/receita_gnre');

let regras = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const TABELAS = ['receitas_gnre', 'gnre', 'parametro_gnre_padrao_estado'];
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

const RECEITA = (codigo, uf, codigoGnre) => ({ codigo, uf, codigo_gnre: codigoGnre, descricao: `RECEITA ${codigoGnre}` });
const prepararReceitas = (lista) => quando(/FROM receitas_gnre WHERE ID = :codigo/, (r) => lista.filter((d) => d.codigo === r.codigo));
const semTabela = (tabela) => quando(new RegExp(`SHOW TABLES LIKE '${tabela}'`), []);

describe('leitura dos dados', () => {
	test('código e descrição em maiúsculas, campos limpos', () => {
		const { dados, problemas } = receitas.lerDados({ uf: 'pr', codigo_gnre: ' ab12 ', descricao: ' ICMS ST ' });
		expect(problemas).toEqual([]);
		expect(dados).toEqual({ uf: 'PR', codigo_gnre: 'AB12', descricao: 'ICMS ST' });
		expect(receitas.lerDados({ uf: 'PR', codigo_gnre: '1', descricao: 'combustíveis' }).dados.descricao).toBe('COMBUSTÍVEIS');
	});

	test('UF, código e descrição obrigatórios; tamanhos', () => {
		expect(receitas.lerDados({ uf: 'XX' }).problemas).toEqual(['Escolha a UF.', 'Informe o código da receita.', 'Informe a descrição.']);
		const { problemas } = receitas.lerDados({ uf: 'SP', codigo_gnre: 'x'.repeat(11), descricao: 'y'.repeat(101) });
		expect(problemas).toEqual(['O código deve ter até 10 caracteres.', 'A descrição deve ter até 100 caracteres.']);
	});
});

describe('validação no banco', () => {
	test('código repetido só na mesma UF (ignorando o próprio registro)', async () => {
		quando(/FROM receitas_gnre WHERE UF = :uf AND UPPER\(TRIM\(CODIGO\)\) = :codigo/, (r) => (r.uf === 'PR' && r.atual !== 4 ? [{ codigo: 4 }] : []));
		await expect(receitas.validar({ uf: 'PR', codigo_gnre: '55', descricao: 'X' })).rejects.toThrow('Já existe a receita 55 em PR (código interno 4).');
		await expect(receitas.validar({ uf: 'SP', codigo_gnre: '55', descricao: 'X' })).resolves.toMatchObject({ uf: 'SP' });
		await expect(receitas.validar({ uf: 'PR', codigo_gnre: '55', descricao: 'X' }, 4)).resolves.toMatchObject({ uf: 'PR' });
	});

	test('banco sem a tabela: aviso em vez de erro', async () => {
		semTabela('receitas_gnre');
		await expect(receitas.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
		await expect(receitas.incluir({ uf: 'PR', codigo_gnre: '1', descricao: 'X' })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});
});

describe('exclusão', () => {
	test('em guias e parâmetros: nada é excluído e a resposta lista os usos', async () => {
		prepararReceitas([RECEITA(1, 'PR', '55'), RECEITA(2, 'SP', '10')]);
		quando(/FROM gnre WHERE RECEITA_GNRE_ID IN/, [{ codigo: 1, qtd: 12 }]);
		quando(/FROM parametro_gnre_padrao_estado WHERE/, [{ codigo: 1, qtd: 2 }]);
		await expect(receitas.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso', detalhes: { bloqueados: [{ codigo: 1, descricao: 'PR 55 - RECEITA 55', usos: ['12 guia(s) GNRe', '2 parâmetro(s) GNRe por estado'] }] },
		});
		expect(ReceitaGnre.destroy).not.toHaveBeenCalled();
	});

	test('banco sem as tabelas de uso: exclui sem consultá-las', async () => {
		prepararReceitas([RECEITA(1, 'PR', '55')]);
		semTabela('gnre');
		semTabela('parametro_gnre_padrao_estado');
		await receitas.excluir('1');
		expect(principal.query.mock.calls.some(([sql]) => /FROM gnre WHERE/.test(sql))).toBe(false);
		expect(ReceitaGnre.destroy).toHaveBeenCalledWith({ where: { codigo: { [Op.in]: [1] } } });
	});

	test('código inexistente: nada é excluído', async () => {
		prepararReceitas([RECEITA(1, 'PR', '55')]);
		await expect(receitas.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(ReceitaGnre.destroy).not.toHaveBeenCalled();
	});
});

describe('listagem', () => {
	test('filtra a UF e busca na descrição ou no código', async () => {
		await receitas.listar({ uf: 'pr', texto: 'icms' }, { permitido: () => true });
		const where = ReceitaGnre.count.mock.calls[0][0].where[Op.and];
		expect(where[0]).toEqual({ uf: 'PR' });
		expect(where[1][Op.or][0][Op.and][0][Op.or]).toEqual([{ descricao: { [Op.like]: '%icms%' } }, { codigo_gnre: { [Op.like]: '%icms%' } }]);
	});

	test('sem a tabela de guias, a coluna de uso vira 0', async () => {
		semTabela('gnre');
		await receitas.listar({ colunas: 'guias' }, { permitido: () => true });
		expect(ReceitaGnre.findAll.mock.calls[0][0].attributes.include[0][0].val).toBe('0');
	});
});

describe('mensagens no feminino', () => {
	test('exclusão bloqueada e registro inexistente', async () => {
		prepararReceitas([RECEITA(1, 'PR', '100102')]);
		quando(/FROM gnre WHERE RECEITA_GNRE_ID IN/, [{ codigo: 1, qtd: 5 }]);
		await expect(receitas.excluir('1')).rejects.toThrow(/^Nenhuma receita foi excluída\. Em uso:/);
		await expect(receitas.excluir('9')).rejects.toThrow('Receita(s) GNRe não encontrada(s): 9');
		await expect(receitas.ler(9)).rejects.toThrow('Receita GNRe 9 não encontrada.');
	});
});
