/*
 * Nota de entrada (POST /faturamentos): só em empresa liberada ao usuário (Colaboradores > Liberação de filial), na nota
 * e em cada parcela. Supervisor e acesso restrito lançam em qualquer empresa. Sem banco.
 * Rodar: npx jest test/financeiro/nota_entrada_empresa_liberada
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockLiberadas = { lista: [1] };

// Conta corrente do vendedor: testada em test/vendas/conta_corrente_vendedor_faturamento.test.js
jest.mock('../../services/vendas/conta_corrente_vendedor/faturamento', () => ({
	lancar: jest.fn(async () => ({ lancamentos: [], avisos: [] })), estornar: jest.fn(async () => ({ lancamentos: [], excluidos: [] })), registrarLogs: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql) => {
		if (/usuario_filial/.test(sql)) return mockLiberadas.lista.map((f) => ({ f }));
		if (/^\s*(UPDATE|INSERT)/.test(sql)) return [1];
		if (/balancos|corretor_estoque/.test(sql)) return [];
		if (/FROM \S*series[\s\S]*FOR UPDATE/.test(sql)) return [{ CODIGO: 1, NOME: 'NF', NUM_AUTO: '0', ULT_NF: 10, REPETIR: 'NAO', ORIGEM: 'P' }];
		if (/cad_nf WHERE SERIE/.test(sql)) return [];
		return [{ CODIGO: 1 }];
	}),
	transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } })),
}));
jest.mock('../../models/financeiro/faturamentos', () => ({ create: jest.fn(async (c) => ({ codigo: 777, ...c })) }));
jest.mock('../../models/geral/series', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ult_nf: 10 })), update: jest.fn() }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(async () => ({ codigo: 5, produtos: 'S', ent_sai: 'E', mov_estoque: 'NNNNNNNNNN', mov_saldo: 'N', gera_financeiro: 'S', setor: 1, tipo: 'C' })) }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async ({ where }) => ({ codigo: where.codigo, ver_repetido: 'N' })) }));
jest.mock('../../models/compra/fornecedor', () => ({ findOne: jest.fn(async () => ({ codigo: 9 })) }));
jest.mock('../../models/geral/cliente', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn() }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ liberado: jest.fn(async () => true) }));
jest.mock('../../services/financeiro/teto_gastos', () => ({ exigir: jest.fn(async () => {}), ErroTetoGastos: class extends Error {} }));
jest.mock('../../utils/helper.util', () => ({
	verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, verificarPermissao: jest.fn(async () => true),
}));

const Faturamento = require('../../models/financeiro/faturamentos');
const { gravar, ErroValidacao } = require('../../services/financeiro/faturamento_entrada');

const corpo = (filial, parcela = {}) => ({
	filial, serie: 1, transacao: 5, cli_for: 'F', codigo_cli_for: 9, total_nf: 80,
	contas_pagar: [{ valor: 80, vencimento: '2026-12-30', ...parcela }],
});
const usuario = (extra = {}) => ({ userId: 2, supervisor: 'N', ...extra });
const lancar = (c, req) => gravar(c, { usuarioId: 2, req });

beforeEach(() => { Faturamento.create.mockClear(); mockLiberadas.lista = [1]; });

test('empresa não liberada: 422 com o caminho da liberação e nada gravado', async () => {
	const erro = await lancar(corpo(3), usuario()).catch((e) => e);
	expect(erro).toBeInstanceOf(ErroValidacao);
	expect(erro.erros).toEqual(['A empresa 3 não está liberada para você (Cadastros > Colaboradores > Liberação de filial).']);
	expect(Faturamento.create).not.toHaveBeenCalled();
});

test('usuário sem nenhuma empresa liberada não lança em nenhuma', async () => {
	mockLiberadas.lista = [];
	await expect(lancar(corpo(1), usuario())).rejects.toBeInstanceOf(ErroValidacao);
	expect(Faturamento.create).not.toHaveBeenCalled();
});

test('parcela em empresa não liberada: 422 dizendo qual parcela', async () => {
	const erro = await lancar(corpo(1, { filial: 3 }), usuario()).catch((e) => e);
	expect(erro).toBeInstanceOf(ErroValidacao);
	expect(erro.erros).toEqual([expect.stringMatching(/^Parcela 1: A empresa 3 não está liberada/)]);
	expect(Faturamento.create).not.toHaveBeenCalled();
});

test('empresas liberadas na nota e na parcela: grava', async () => {
	mockLiberadas.lista = [1, 3];
	await lancar(corpo(1, { filial: 3 }), usuario());
	expect(Faturamento.create).toHaveBeenCalledTimes(1);
});

test.each([['supervisor', { supervisor: 'S' }], ['acesso restrito', { restrito: true }]])('%s lança em qualquer empresa', async (_, extra) => {
	mockLiberadas.lista = [];
	await lancar(corpo(3, { filial: 4 }), usuario(extra));
	expect(Faturamento.create).toHaveBeenCalledTimes(1);
});
