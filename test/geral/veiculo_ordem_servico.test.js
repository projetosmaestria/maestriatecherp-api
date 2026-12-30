/*
 * POST /veiculos/:id/ordens_servico (controllers/geral/veiculo_acoes.js): permissão 006.03, conferências e gravação com
 * a auditoria. Sem banco.
 * Rodar: npx jest test/geral/veiculo_ordem_servico
 */
const mockT = { commit: jest.fn(async () => {}), rollback: jest.fn(async () => {}) };
const mockGravados = [];
const mockCadastros = { cad_prod: [4], cad_serv: [2], cad_vend: [9], cad_forn: [] };
let mockVeiculo = null;
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_publico', () => ({
	transaction: jest.fn(async () => mockT),
	query: jest.fn(async (sql, { replacements = {} } = {}) => {
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) { mockGravados.push({ sql, dados: replacements }); return [77]; }
		if (/FROM cad_veic WHERE CODIGO/.test(sql)) return mockVeiculo ? [mockVeiculo] : [];
		const tabela = Object.keys(mockCadastros).find((n) => new RegExp(`FROM ${n} WHERE CODIGO IN`).test(sql));
		return tabela ? mockCadastros[tabela].filter((c) => replacements.c.includes(c)).map((codigo) => ({ codigo })) : [];
	}),
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'teste', banco: (n) => `teste_${n}`, porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => null) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { incluirOrdemServico } = require('../../controllers/geral/veiculo_acoes');

const pedir = async (body) => {
	const res = { statusCode: 200 };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	await incluirOrdemServico({ userId: 7, params: { id: '12' }, body, headers: {} }, res);
	return res;
};
const OS = { data_ordem: '2026-12-30', observacoes: 'Revisão', mecanico_id: 9, produtos: [{ produto_id: 4, quantidade: 1 }], servicos: [{ servico_id: 2, quantidade: 1 }] };

beforeEach(() => {
	jest.clearAllMocks();
	mockGravados.length = 0;
	mockVeiculo = { CODIGO: 12, PLACA: 'ABC1D23', CONTROLA_MANUTENCAO: 'QUILOMETROS', ULT_KM: 1000 };
	helper.verificarPermissao.mockResolvedValue(true);
});

test('sem a 006.03: 403 com o caminho da permissão e nada gravado', async () => {
	helper.verificarPermissao.mockResolvedValue(false);
	const r = await pedir(OS);
	expect(r.statusCode).toBe(403);
	expect(r.corpo.message).toMatch(/006\.03/);
	expect(helper.verificarPermissao).toHaveBeenCalledWith('006.03', 7);
	expect(mockGravados).toHaveLength(0);
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('sem itens ou com cadastro que não existe: 422 com a lista e nada gravado', async () => {
	expect((await pedir({ ...OS, produtos: [], servicos: [] })).corpo.erros).toEqual(['Inclua ao menos um produto ou um serviço']);
	const r = await pedir({ ...OS, produtos: [{ produto_id: 99, quantidade: 1 }], fornecedor_id: 5 });
	expect(r.statusCode).toBe(422);
	expect(r.corpo.erros).toEqual(['Produto 99 não encontrado', 'Fornecedor 5 não encontrado']);
	expect(mockGravados).toHaveLength(0);
});

test('veículo que não existe: 404', async () => {
	mockVeiculo = null;
	expect((await pedir(OS)).statusCode).toBe(404);
	expect(mockGravados).toHaveLength(0);
});

test('grava a ordem com os itens e registra a auditoria', async () => {
	const r = await pedir(OS);
	expect(r.statusCode).toBe(200);
	expect(r.corpo.id).toBe(77);
	expect(mockGravados.filter((g) => /INSERT INTO ordem_servico \(/.test(g.sql))[0].dados).toMatchObject({ EQUIPAMENTO_ID: 12, DATA_ORDEM: '2026-12-30', STATUS: 'ABERTO' });
	expect(mockGravados.filter((g) => /INSERT INTO ordem_servico_item/.test(g.sql))).toHaveLength(2);
	expect(mockT.commit).toHaveBeenCalled();
	expect(auditoria.registrar).toHaveBeenCalledTimes(1);
});
