/*
 * Testes do cadastro de seguradoras (services/vendas/seguradora.js) e de utils/documentos.js, sem banco:
 * validação (nome, tamanhos, CNPJ e CPF/CNPJ do responsável, inclusive CNPJ alfanumérico), nome repetido,
 * exclusão tudo ou nada com os MDF-e, banco sem as tabelas e busca.
 * Rodar: npx jest test/vendas/seguradora
 */
jest.mock('../../models/vendas/seguradora', () => ({
	create: jest.fn(async (dados) => ({ codigo: 10, ...dados })),
	update: jest.fn(async () => [1]),
	destroy: jest.fn(async () => 1),
	count: jest.fn(async () => 0),
	findAll: jest.fn(async () => []),
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const { Op } = require('sequelize');
const Seguradora = require('../../models/vendas/seguradora');
const principal = require('../../databases/sq_principal');
const seguradoras = require('../../services/vendas/seguradora');
const documentos = require('../../utils/documentos');

let regras = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE 'seguradora'/, [{ t: 'seguradora' }]);
	quando(/SHOW TABLES LIKE 'mdfe_seguros'/, [{ t: 'mdfe_seguros' }]);
});

const SEGURADORA = (codigo, nome) => ({ codigo, nome, cnpj: '', nome_responsavel: '', cpf_responsavel: '', numero_apolice: '', numero_averbacao: '', data_cadastro: '2026-11-05' });
const prepararSeguradoras = (lista) => quando(/FROM seguradora WHERE ID = :codigo/, (r) => lista.filter((s) => s.codigo === r.codigo));

describe('documentos (CPF e CNPJ)', () => {
	test('CPF e CNPJ numéricos válidos e inválidos', () => {
		expect(documentos.cpfValido('529.982.247-25')).toBe(true);
		expect(documentos.cpfValido('529.982.247-24')).toBe(false);
		expect(documentos.cpfValido('111.111.111-11')).toBe(false);
		expect(documentos.cnpjValido('11.222.333/0001-81')).toBe(true);
		expect(documentos.cnpjValido('11.222.333/0001-82')).toBe(false);
	});

	test('CNPJ alfanumérico (exemplo da Receita)', () => {
		expect(documentos.cnpjValido('12.ABC.345/01DE-35')).toBe(true);
		expect(documentos.cnpjValido('12.ABC.345/01DE-36')).toBe(false);
		expect(documentos.formatar('12abc34501de35')).toBe('12.ABC.345/01DE-35');
	});

	test('formata CPF e CNPJ; escolhe a validação pelo tamanho', () => {
		expect(documentos.formatar('52998224725')).toBe('529.982.247-25');
		expect(documentos.formatar('11222333000181')).toBe('11.222.333/0001-81');
		expect(documentos.valido('52998224725')).toBe(true);
		expect(documentos.valido('11222333000181')).toBe(true);
		expect(documentos.valido('123')).toBe(false);
	});
});

describe('leitura dos dados', () => {
	test('nome como digitado, apólice em maiúsculas, documentos formatados e campos vazios aceitos', () => {
		const { dados, problemas } = seguradoras.lerDados({ nome: ' Porto Seguro ', cnpj: '11222333000181', cpf_responsavel: '52998224725', numero_apolice: 'ab12' });
		expect(problemas).toEqual([]);
		expect(dados).toEqual({
			nome: 'Porto Seguro', cnpj: '11.222.333/0001-81', cpf_responsavel: '529.982.247-25',
			nome_responsavel: '', numero_apolice: 'AB12', numero_averbacao: '',
		});
	});

	test('nome obrigatório, tamanhos e documentos inválidos', () => {
		const { problemas } = seguradoras.lerDados({ nome: '', cnpj: '11222333000182', cpf_responsavel: '123', numero_apolice: 'x'.repeat(21) });
		expect(problemas).toEqual([
			'Informe o nome da seguradora.',
			'O número da apólice deve ter até 20 caracteres.',
			'CNPJ da seguradora inválido.',
			'CPF/CNPJ do responsável inválido.',
		]);
	});

	test('CPF não serve como CNPJ da seguradora', () => {
		expect(seguradoras.lerDados({ nome: 'X', cnpj: '52998224725' }).problemas).toEqual(['CNPJ da seguradora inválido.']);
	});
});

describe('validação no banco', () => {
	test('nome repetido é recusado (ignorando o próprio registro)', async () => {
		quando(/FROM seguradora WHERE UPPER\(TRIM\(NOME\)\) = UPPER\(:nome\)/, (r) => (r.codigo === 4 ? [] : [{ codigo: 4 }]));
		await expect(seguradoras.validar({ nome: 'porto' })).rejects.toMatchObject({ detalhes: { erros: ['Já existe a seguradora "porto" (código 4).'] } });
		await expect(seguradoras.validar({ nome: 'porto' }, 4)).resolves.toMatchObject({ nome: 'porto' });
	});

	test('banco sem a tabela seguradora: aviso em vez de erro', async () => {
		quando(/SHOW TABLES LIKE 'seguradora'/, []);
		await expect(seguradoras.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
		await expect(seguradoras.incluir({ nome: 'X' })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('inclusão grava a data de hoje', async () => {
		prepararSeguradoras([SEGURADORA(10, 'X')]);
		await seguradoras.incluir({ nome: 'x' });
		expect(Seguradora.create.mock.calls[0][0].data_cadastro).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	});

	test('alteração não mexe na data de cadastro', async () => {
		prepararSeguradoras([SEGURADORA(3, 'X')]);
		await seguradoras.alterar(3, { nome: 'y', data_cadastro: '2000-01-01' });
		expect(Seguradora.update.mock.calls[0][0]).not.toHaveProperty('data_cadastro');
	});
});

describe('exclusão', () => {
	test('em MDF-e: nada é excluído e a resposta lista os usos', async () => {
		prepararSeguradoras([SEGURADORA(1, 'A'), SEGURADORA(2, 'B')]);
		quando(/FROM mdfe_seguros/, [{ codigo: 2, qtd: 3 }]);
		await expect(seguradoras.excluir('1,2')).rejects.toMatchObject({ tipo: 'em_uso', detalhes: { bloqueados: [{ codigo: 2, nome: 'B', usos: ['3 MDF-e'] }] } });
		expect(Seguradora.destroy).not.toHaveBeenCalled();
	});

	test('banco sem MDF-e: exclui sem conferir', async () => {
		prepararSeguradoras([SEGURADORA(1, 'A')]);
		quando(/SHOW TABLES LIKE 'mdfe_seguros'/, []);
		await seguradoras.excluir('1');
		expect(Seguradora.destroy).toHaveBeenCalledWith({ where: { codigo: { [Op.in]: [1] } } });
	});

	test('chave estrangeira não prevista vira 409', async () => {
		prepararSeguradoras([SEGURADORA(1, 'A')]);
		Seguradora.destroy.mockRejectedValueOnce(Object.assign(new Error('fk'), { original: { code: 'ER_ROW_IS_REFERENCED_2' } }));
		await expect(seguradoras.excluir('1')).rejects.toMatchObject({ tipo: 'em_uso' });
	});

	test('código inexistente: nada é excluído', async () => {
		prepararSeguradoras([SEGURADORA(1, 'A')]);
		await expect(seguradoras.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(Seguradora.destroy).not.toHaveBeenCalled();
	});
});

describe('listagem', () => {
	test('busca por palavras em nome, CNPJ, responsável e CPF, ou pelo código', async () => {
		await seguradoras.listar({ texto: '12' }, { permitido: () => true });
		const busca = Seguradora.count.mock.calls[0][0].where[Op.and][0][Op.or];
		expect(busca[0][Op.and][0][Op.or]).toHaveLength(4);
		expect(busca[1]).toEqual({ codigo: 12 });
	});

	test('sem a tabela de MDF-e, a coluna de uso vira 0', async () => {
		quando(/SHOW TABLES LIKE 'mdfe_seguros'/, []);
		await seguradoras.listar({ colunas: 'mdfes' }, { permitido: () => true });
		const incluidos = Seguradora.findAll.mock.calls[0][0].attributes.include;
		expect(incluidos[0][0].val).toBe('0');
	});
});
