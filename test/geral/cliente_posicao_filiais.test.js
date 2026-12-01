/*
 * Clientes > Mais ações > Posição do cliente (GET /cliente/:id/posicao, controllers/geral/cliente_acoes.js):
 * todo movimento por empresa (notas, produtos, orçamentos/pedidos, contas a receber) só das empresas liberadas
 * ao usuário (utils/filiais_usuario.js). Sem banco: as consultas são registradas e respondidas por regras. Dados fictícios.
 * Rodar: npx jest test/geral/cliente_posicao_filiais
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockSqls = [];
const mockConsulta = jest.fn(async (sql) => {
	const texto = sql.replace(/\s+/g, ' ').trim();
	mockSqls.push(texto);
	if (/FROM cad_clie WHERE CODIGO/.test(texto)) return [{ codigo: 7, nome: 'Cliente Fictício', apelido: '', vendedor: 1, credito: 50, credito_liberado: 10 }];
	if (/COUNT\(\*\) notas, COALESCE/.test(texto)) return [{ notas: 2, valor: 300 }];
	if (/ct_receb/.test(texto)) return [{ a_receber: 120, titulos: 2, vencido: 20, titulos_vencidos: 1, vencido_desde: '2026-01-10' }];
	if (/nf\.NUMERO_NF numero/.test(texto)) return [{ codigo: 9, numero: 101, serie: '1', data: '2026-11-01', valor: 200 }];
	return [];
});
jest.mock('../../databases/sq_publico', () => ({ query: (...a) => mockConsulta(...a), define: jest.fn(() => ({})) }));
jest.mock('../../databases/sq_principal', () => ({ query: (...a) => mockConsulta(...a), define: jest.fn(() => ({})) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(), condicao: jest.fn() }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	acessoRecebimentos: jest.fn(async () => ({ permitido: true, todos: true, restritoAoProprio: false })),
	condicaoAcesso: jest.fn(() => ''),
}));

const filiais = require('../../utils/filiais_usuario');
const receber = require('../../controllers/financeiro/contas_receber');
const controller = require('../../controllers/geral/cliente_acoes');

function liberar(lista) {
	filiais.permitidas.mockResolvedValue(lista);
	filiais.condicao.mockImplementation(async (req, coluna) => (lista === null ? '' : lista.length ? ` AND ${coluna} IN (${lista.join(',')})` : ' AND 1 = 0'));
}

async function chamar() {
	const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
	await controller.posicao({ params: { id: 7 }, query: {}, userId: 1, supervisor: 'N' }, res);
	return res;
}

const movimento = () => mockSqls.filter((s) => /cad_nf|cad_orca|ct_receb/.test(s));

beforeEach(() => { mockSqls.length = 0; jest.clearAllMocks(); });

test('usuário com empresas liberadas: todas as consultas de movimento levam a condição da empresa', async () => {
	liberar([1, 3]);
	const res = await chamar();
	expect(res.status).not.toHaveBeenCalled();
	const sqls = movimento();
	expect(sqls.length).toBe(6);
	for (const s of sqls) {
		const coluna = /ct_receb/.test(s) ? 'cr.FILIAL' : /FROM teste_principal\.cad_orca/.test(s) ? 'o.FILIAL' : 'nf.FILIAL';
		expect(s).toContain(`AND ${coluna} IN (1,3)`);
	}
	const corpo = res.json.mock.calls[0][0];
	expect(corpo.filiais).toEqual([1, 3]);
	expect(corpo.ultima_compra).toEqual({ data: '2026-11-01', valor: 200 });
	expect(corpo.financeiro).toMatchObject({ a_receber: 120, vencido: 20, titulos_vencidos: 1, credito: 50, credito_liberado: 10 });
});

test('sem empresa liberada, o movimento não traz nada', async () => {
	liberar([]);
	await chamar();
	for (const s of movimento()) expect(s).toContain('AND 1 = 0');
});

test('supervisor / todas as empresas: sem condição de empresa', async () => {
	liberar(null);
	const res = await chamar();
	for (const s of movimento()) expect(s).not.toMatch(/FILIAL IN|1 = 0/);
	expect(res.json.mock.calls[0][0].filiais).toBeNull();
});

test('sem acesso ao contas a receber: financeiro bloqueado e sem consulta aos títulos', async () => {
	liberar(null);
	receber.acessoRecebimentos.mockResolvedValueOnce({ permitido: false });
	const res = await chamar();
	expect(mockSqls.some((s) => /ct_receb/.test(s))).toBe(false);
	expect(res.json.mock.calls[0][0].financeiro).toEqual({ bloqueado: true });
});
