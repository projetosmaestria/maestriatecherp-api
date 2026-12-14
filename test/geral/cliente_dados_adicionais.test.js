/*
 * Dados adicionais do cadastro de clientes (controllers/geral/cliente_dados_adicionais.js): validação dos tipos novos
 * em cliente_cadastro.validarCampos (decimal, blob, lista com nulo, data futura, vínculos), gravação dos blobs em
 * latin1 fora do model, permissões 001.25/001.37 e empresa padrão liberada. Sem banco.
 * Rodar: npx jest test/geral/cliente_dados_adicionais.test.js
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockPermissoes = new Set();
const mockConsultas = [];
let mockExiste = () => true;
let mockColunas = new Set(['OPCAO_SIMPLES_IBSCBS']);

jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(async (sql, op = {}) => {
		mockConsultas.push({ sql: String(sql).replace(/\s+/g, ' '), valores: op.replacements });
		if (/^SELECT 1 FROM/.test(String(sql).trim())) return mockExiste(String(sql), op.replacements) ? [{ 1: 1 }] : [];
		return [];
	}),
	escape: (v) => `'${v}'`,
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]), condicao: jest.fn(async () => ''), liberada: jest.fn(async (req, f) => Number(f) === 1),
}));
jest.mock('../../utils/parametros_cliente', () => ({ regras: async () => ({}) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
// Colunas opcionais (scripts que podem não ter sido aplicados na base da empresa)
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async (tabela, coluna) => mockColunas.has(coluna)) }));

const cadastro = require('../../controllers/geral/cliente_cadastro');
const adicionais = require('../../controllers/geral/cliente_dados_adicionais');

beforeEach(() => {
	mockPermissoes.clear(); mockConsultas.length = 0; mockExiste = () => true;
	mockColunas = new Set(['OPCAO_SIMPLES_IBSCBS']);
});

describe('validação dos campos adicionais', () => {
	test('valores válidos são normalizados', async () => {
		const dados = {};
		const problemas = [];
		await cadastro.validarCampos({
			perc_desc: '7.456', potencial_compra: '', observacoes: 'Texto  \n', data_falecimento: '', monitorado_ate: '2099-01-01',
			forma_pgto4: '2', transacao_padrao_id: 0, lig_id_plano_financeiro: 0, cep_conjuge: '', pais_conjuge: '', sexo: 'F',
		}, dados, problemas);
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({
			perc_desc: 7.46, potencial_compra: null, observacoes: 'Texto', data_falecimento: '1899-12-30', monitorado_ate: '2099-01-01',
			forma_pgto4: 2, transacao_padrao_id: null, lig_id_plano_financeiro: 0, cep_conjuge: '00000-000', pais_conjuge: '1058', sexo: 'F',
		});
	});

	test('valores inválidos voltam todos na lista de problemas', async () => {
		mockExiste = (sql) => !/transacoes/.test(sql);
		const problemas = [];
		await cadastro.validarCampos({ perc_desc: 101, estado_civil: 'Z', email4: 'sem-arroba', data_recad: '2999-01-01', transacao_padrao_id: 77 }, {}, problemas);
		expect(problemas).toEqual(expect.arrayContaining([
			'% de desconto deve ficar entre 0 e 100', 'Estado civil inválido', 'Referência comercial 1: e-mail inválido',
			'Data de recadastro inválida', 'Transação padrão não encontrado(a): 77',
		]));
	});

	test('rótulos dos campos adicionais entram no log', () => {
		expect(cadastro.ROTULOS.perc_desc_adicional_financeiro).toBe('% de desconto (adicional financeiro)');
		expect(cadastro.ROTULOS.ref4).toBe('Referência comercial 1: empresa');
		const log = cadastro.paraLog({ potencial_compra: '80', observacoes: Buffer.from('Ação', 'latin1'), perc_desc: 5 }, null);
		expect(log).toMatchObject({ potencial_compra: '80%', observacoes: 'Ação', perc_desc: '5,00' });
	});
});

describe('gravação fora do model', () => {
	test('separar tira os campos adicionais e gravar usa latin1 nos blobs', async () => {
		const dados = { nome: 'X', observacoes: 'Ação “nova”', perc_desc: 3 };
		const extras = adicionais.separar(dados);
		expect(dados).toEqual({ nome: 'X' });
		await adicionais.gravar(10, extras);
		const upd = mockConsultas.find((c) => c.sql.startsWith('UPDATE cad_clie'));
		expect(upd.sql).toMatch(/`OBSERVACOES` = :observacoes/);
		expect(Buffer.isBuffer(upd.valores.observacoes)).toBe(true);
		expect(upd.valores.observacoes.toString('latin1')).toBe('Ação "nova"');
		expect(upd.valores.codigo).toBe(10);
	});

	test('recadastro: hoje no cadastro novo e ao gravar o formulário sem mudar a data', () => {
		const novo = {};
		adicionais.recadastro(novo, null);
		expect(novo.data_recad).toBe(adicionais.hoje());
		const igual = { data_recad: '2026-01-10' };
		adicionais.recadastro(igual, { data_recad: '2026-01-10' }, true);
		expect(igual.data_recad).toBe(adicionais.hoje());
		const outra = { data_recad: '2026-01-05' };
		adicionais.recadastro(outra, { data_recad: '2026-01-10' }, true);
		expect(outra.data_recad).toBe('2026-01-05');
		const parcial = {};
		adicionais.recadastro(parcial, { data_recad: '2026-01-10' }, false);
		expect(parcial.data_recad).toBeUndefined();
	});
});

describe('opção do Simples para IBS/CBS (coluna opcional)', () => {
	test('valida a lista e grava quando a coluna existe', async () => {
		const problemas = [];
		const dados = {};
		await cadastro.validarCampos({ opcao_simples_ibscbs: 'SIMPLES_FORA_DAS' }, dados, problemas);
		expect(problemas).toEqual([]);
		await cadastro.validarCampos({ opcao_simples_ibscbs: 'X' }, {}, problemas);
		expect(problemas).toEqual(['Simples: IBS/CBS inválido']);
		await adicionais.gravar(10, adicionais.separar(dados));
		const upd = mockConsultas.find((c) => c.sql.startsWith('UPDATE cad_clie'));
		expect(upd.sql).toMatch(/`OPCAO_SIMPLES_IBSCBS` = :opcao_simples_ibscbs/);
		expect(upd.valores.opcao_simples_ibscbs).toBe('SIMPLES_FORA_DAS');
	});

	test('sem a coluna na base: não lê, não grava e a tela recebe o padrão', async () => {
		mockColunas = new Set();
		await adicionais.gravar(10, { opcao_simples_ibscbs: 'SIMPLES_MEI' });
		expect(mockConsultas.find((c) => c.sql.startsWith('UPDATE cad_clie'))).toBeUndefined();
		await adicionais.ler(10);
		const sel = mockConsultas.find((c) => c.sql.startsWith('SELECT') && c.sql.includes('FROM cad_clie'));
		expect(sel.sql).not.toMatch(/OPCAO_SIMPLES_IBSCBS/);
		const op = await adicionais.opcoes({});
		expect(op.tem_opcao_simples_ibscbs).toBe(false);
		expect(op.opcoes_simples_ibscbs).toMatchObject({ SIMPLES_DENTRO_DAS: expect.any(String), SIMPLES_FORA_DAS: expect.any(String), SIMPLES_MEI: 'MEI' });
	});
});

describe('permissões e empresa padrão', () => {
	const req = { userId: 5 };
	const atual = { codigo: 9, data_recad: '2026-01-10', perc_desc_adicional_financeiro: 2, empresa_padrao_id: 0 };

	test('mudar a data de recadastro exige 001.25', async () => {
		expect(await adicionais.conferir(req, { data_recad: '2026-02-01' }, atual)).toMatchObject({ status: 403, funcao: expect.stringContaining('001.25') });
		expect(await adicionais.conferir(req, { data_recad: '2026-01-10' }, atual)).toBeNull();
		mockPermissoes.add('001.25');
		expect(await adicionais.conferir(req, { data_recad: '2026-02-01' }, atual)).toBeNull();
	});

	test('mudar o % de desconto adicional financeiro exige 001.37 (também no cadastro novo)', async () => {
		expect(await adicionais.conferir(req, { perc_desc_adicional_financeiro: 3 }, atual)).toMatchObject({ status: 403, funcao: expect.stringContaining('001.37') });
		expect(await adicionais.conferir(req, { perc_desc_adicional_financeiro: 2 }, atual)).toBeNull();
		expect(await adicionais.conferir(req, { perc_desc_adicional_financeiro: 1 }, null)).toMatchObject({ status: 403 });
		expect(await adicionais.conferir(req, { perc_desc_adicional_financeiro: 0 }, null)).toBeNull();
	});

	test('empresa padrão só entre as liberadas e representante diferente do próprio cliente', async () => {
		expect(await adicionais.conferir(req, { empresa_padrao_id: 3 }, atual)).toMatchObject({ status: 422 });
		expect(await adicionais.conferir(req, { empresa_padrao_id: 1 }, atual)).toBeNull();
		expect(await adicionais.conferir(req, { representante_id: 9 }, atual)).toMatchObject({ status: 422 });
	});
});
