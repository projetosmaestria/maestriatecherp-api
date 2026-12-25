/*
 * Parâmetros e liberações do desktop na nota de entrada (docs/nota_entrada/09_parametros.md): lista de fornecedores do
 * colaborador, setor inativo ou não liberado, data de entrada (032.03) e o que a tela recebe. Sem banco.
 * Rodar: npx jest test/financeiro/nota_entrada_parametros
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockBanco = {};
// Conta corrente do vendedor: testada em test/vendas/conta_corrente_vendedor_faturamento.test.js
jest.mock('../../services/vendas/conta_corrente_vendedor/faturamento', () => ({
	lancar: jest.fn(async () => ({ lancamentos: [], avisos: [] })), estornar: jest.fn(async () => ({ lancamentos: [], excluidos: [] })), registrarLogs: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql) => {
		if (/setores_vendedor/.test(sql)) return mockBanco.vinculados.map((setor) => ({ setor }));
		if (/\.setores /.test(sql)) return mockBanco.setor ? [mockBanco.setor] : [];
		if (/\.parametros/.test(sql)) return [mockBanco.parametros];
		if (/cad_prod/.test(sql)) return [{ codigo: 50, exibido: 'FAB-1' }];
		if (/^\s*(UPDATE|INSERT)/.test(sql)) return [1];
		if (/balancos|corretor_estoque/.test(sql)) return [];
		if (/FROM \S*series[\s\S]*FOR UPDATE/.test(sql)) return [{ CODIGO: 1, NOME: 'NF', NUM_AUTO: '0', ULT_NF: 10, REPETIR: 'NAO', ORIGEM: 'P' }];
		if (/cad_nf WHERE SERIE/.test(sql)) return [];
		return [{ CODIGO: 1 }];
	}),
	transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } })),
}));
const mockTransacao = { codigo: 5, produtos: 'S', ent_sai: 'E', mov_estoque: 'NNNNNNNNNN', mov_saldo: 'N', gera_financeiro: 'N', setor: 0, tipo: 'C' };
jest.mock('../../models/financeiro/faturamentos', () => ({ create: jest.fn(async (c) => ({ codigo: 777, ...c })) }));
jest.mock('../../models/geral/series', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ult_nf: 10 })), update: jest.fn() }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(async () => mockTransacao) }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ver_repetido: 'N' })) }));
jest.mock('../../models/compra/fornecedor', () => ({ findOne: jest.fn(async () => ({ codigo: 9 })) }));
jest.mock('../../models/geral/cliente', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn() }));
jest.mock('../../services/financeiro/teto_gastos', () => ({ exigir: jest.fn(async () => {}), ErroTetoGastos: class extends Error {} }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ liberado: jest.fn(async () => mockBanco.fornecedor), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), permitidas: jest.fn(async () => null), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/helper.util', () => ({
	verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, ehSupervisor: (v) => v === 'S',
	verificarPermissao: jest.fn(async (codigo) => mockBanco.permissoes.includes(codigo)),
}));

const Faturamento = require('../../models/financeiro/faturamentos');
const parametros = require('../../services/financeiro/nota_entrada_parametros');
const { gravar, ErroValidacao, ErroPermissao } = require('../../services/financeiro/faturamento_entrada');

const REQ = { userId: 2, supervisor: 'N' };
const dia = (n) => { const d = new Date(Date.now() - 3 * 3600e3 + n * 864e5); return d.toISOString().slice(0, 10); };
const corpo = (extra = {}) => ({ filial: 1, serie: 1, transacao: 5, cli_for: 'F', codigo_cli_for: 9, total_nf: 80, ...extra });
const lancar = (extra, opcoes = {}) => gravar(corpo(extra), { usuarioId: 2, req: { ...REQ }, ...opcoes });
const gravada = () => Faturamento.create.mock.calls[0][0].dt_saida_entrada;

beforeEach(() => {
	Faturamento.create.mockClear();
	mockTransacao.ent_sai = 'E';
	Object.assign(mockBanco, { fornecedor: true, permissoes: [], vinculados: [], setor: { CODIGO: 3, ativo: 'S', nome: 'LOJA' }, parametros: { agrupa: 'N', setor: 'N', codigo: 0 } });
});

test('fornecedor fora da lista do colaborador: 422 e nada gravado', async () => {
	mockBanco.fornecedor = false;
	const erro = await lancar().catch((e) => e);
	expect(erro).toBeInstanceOf(ErroValidacao);
	expect(erro.erros).toEqual([expect.stringMatching(/fornecedor 9 está fora da sua lista/)]);
	expect(Faturamento.create).not.toHaveBeenCalled();
});

describe('setor de estoque', () => {
	test('inexistente ou inativo não entra', async () => {
		mockBanco.setor = null;
		expect(await parametros.conferirSetor(REQ, 3)).toMatch(/não encontrado/);
		mockBanco.setor = { CODIGO: 3, ativo: 'N', nome: 'LOJA' };
		expect(await parametros.conferirSetor(REQ, 3)).toBe('O setor de estoque 3 - LOJA está inativo.');
	});
	test('fora dos setores vinculados ao usuário: recusado; vinculado ou sem vínculo nenhum: aceito', async () => {
		mockBanco.vinculados = [7];
		expect(await parametros.conferirSetor(REQ, 3)).toMatch(/não está liberado para você/);
		mockBanco.vinculados = [7, 3];
		expect(await parametros.conferirSetor(REQ, 3)).toBe('');
		mockBanco.vinculados = [];
		expect(await parametros.conferirSetor(REQ, 3)).toBe('');
	});
	test('050.08, supervisor e acesso restrito usam qualquer setor ativo', async () => {
		mockBanco.vinculados = [7];
		expect(await parametros.conferirSetor({ userId: 2, supervisor: 'S' }, 3)).toBe('');
		expect(await parametros.conferirSetor({ userId: 2, restrito: true }, 3)).toBe('');
		mockBanco.permissoes = ['050.08'];
		expect(await parametros.conferirSetor(REQ, 3)).toBe('');
	});
	test('nota que não movimenta estoque não é barrada pelo setor', async () => {
		mockBanco.vinculados = [7];
		await lancar({ setor: 3 });
		expect(Faturamento.create).toHaveBeenCalledTimes(1);
	});
});

describe('data de entrada', () => {
	const emissao = { data_emissao: dia(-5) };
	test('sem data vale hoje', async () => {
		await lancar();
		expect(gravada()).toBe(dia(0));
	});
	test('diferente de hoje sem a 032.03: sem permissão e nada gravado', async () => {
		mockBanco.permissoes = ['032.02'];
		const erro = await lancar({ ...emissao, dt_saida_entrada: dia(-2) }).catch((e) => e);
		expect(erro).toBeInstanceOf(ErroPermissao);
		expect(erro.permissao.codigo).toBe('032.03');
		expect(Faturamento.create).not.toHaveBeenCalled();
	});
	test('com a 032.03 grava a data informada', async () => {
		mockBanco.permissoes = ['032.02', '032.03'];
		await lancar({ ...emissao, dt_saida_entrada: dia(-2) });
		expect(gravada()).toBe(dia(-2));
	});
	test('futura ou antes da emissão: 422', async () => {
		mockBanco.permissoes = ['032.02', '032.03'];
		await expect(lancar({ dt_saida_entrada: dia(1) })).rejects.toMatchObject({ erros: ['A data de entrada não pode ser maior que a data de hoje.'] });
		await expect(lancar({ data_emissao: dia(-1), dt_saida_entrada: dia(-3) })).rejects.toMatchObject({ erros: [expect.stringMatching(/emissão não pode ser maior que a data de entrada/)] });
	});
	test('aplicativo sem a permissão, com o aparelho em outra data: vale a de hoje', async () => {
		await lancar({ dt_saida_entrada: dia(-1) }, { origemApp: true });
		expect(gravada()).toBe(dia(0));
	});
	test('transação de saída não pede a 032.03', async () => {
		mockTransacao.ent_sai = 'S';
		await lancar({ data_emissao: dia(-3), dt_saida_entrada: dia(-2) });
		expect(gravada()).toBe(dia(-2));
	});
});

test('regras da tela: agrupar, setor da empresa (a 050.08 dispensa) e código do produto', async () => {
	mockBanco.parametros = { agrupa: 'S', setor: 'S', codigo: '1' };
	expect(await parametros.regras(REQ)).toEqual({ agrupar_repetido: true, setor_da_empresa: true, codigo_produto: 1 });
	mockBanco.permissoes = ['050.08'];
	expect((await parametros.regras(REQ)).setor_da_empresa).toBe(false);
});

test('códigos: só com o parâmetro diferente do código do produto e ignorando o que não é número', async () => {
	expect(await parametros.codigos({ query: { produtos: '50' } })).toEqual({});
	mockBanco.parametros = { codigo: 1 };
	expect(await parametros.codigos({ query: { produtos: '50,abc,-1' } })).toEqual({ 50: 'FAB-1' });
	expect(await parametros.codigos({ query: {} })).toEqual({});
});
