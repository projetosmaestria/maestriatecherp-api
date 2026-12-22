// Vínculo do retrabalho em compras e contas a pagar (services/ppcp/retrabalho_vinculos.js), sem banco
const mockQuery = jest.fn();
jest.mock('../../databases/sq_principal', () => ({ query: (...a) => mockQuery(...a) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 't' }));

const v = require('../../services/ppcp/retrabalho_vinculos');

const responder = (regras) => mockQuery.mockImplementation(async (sql, op) => {
	const r = regras.find(([er]) => er.test(sql));
	return r ? (typeof r[1] === 'function' ? r[1](sql, op) : r[1]) : [];
});

beforeEach(() => { mockQuery.mockReset(); mockQuery.mockResolvedValue([]); });

describe('validar', () => {
	test('fora do corpo mantém o gravado (undefined) e vazio ou zero tira o vínculo, sem consultar', async () => {
		expect(await v.validar({}, undefined)).toEqual({ valor: undefined, erro: '' });
		for (const vazio of [null, '', '0', 0]) expect(await v.validar({}, vazio)).toEqual({ valor: null, erro: '' });
		expect(mockQuery).not.toHaveBeenCalled();
	});
	test('o já gravado é aceito sem conferir a empresa', async () => {
		expect(await v.validar({}, '12', { atual: 12 })).toEqual({ valor: 12, erro: '' });
		expect(mockQuery).not.toHaveBeenCalled();
	});
	test('texto que não é número e retrabalho inexistente viram erro', async () => {
		expect((await v.validar({}, '12abc')).erro).toBeTruthy();
		expect((await v.validar({}, -3)).erro).toBeTruthy();
		expect((await v.validar({}, 999)).erro).toBeTruthy();
	});
});

describe('propagarParaOrcamento', () => {
	const solic = [{ tipo: 'P', codigo: 1 }, { tipo: 'S', codigo: 2 }];
	const gravou = () => mockQuery.mock.calls.some(([sql]) => /UPDATE .*cad_comp/.test(sql));
	test('um só retrabalho nas solicitações: grava no orçamento que está sem', async () => {
		responder([[/UPDATE .*cad_comp/, [undefined, 1]], [/DISTINCT RETRABALHO_ID/, [{ id: 7 }]], [/retrabalho r/, [{ codigo: 7, texto: '7 - Pedido 10' }]]]);
		await v.propagarParaOrcamento(50, solic);
		const [sql, op] = mockQuery.mock.calls.find(([s]) => /UPDATE .*cad_comp/.test(s));
		expect(sql).toContain('RETRABALHO_ID IS NULL');
		expect(op.replacements).toEqual({ id: 7, orcamento: 50 });
	});
	test('retrabalhos diferentes: não escolhe nenhum', async () => {
		responder([[/solic_compra/, [{ id: 7 }]], [/solic_servico/, [{ id: 8 }]]]);
		expect(await v.propagarParaOrcamento(50, solic)).toBeNull();
		expect(gravou()).toBe(false);
	});
	test('solicitações sem retrabalho: nada a fazer', async () => {
		expect(await v.propagarParaOrcamento(50, solic)).toBeNull();
		expect(gravou()).toBe(false);
	});
});

test('gastos vinculados não contam de novo os títulos das despesas do retrabalho', () => {
	expect(v.SQL.gastosVinculados('r')).toMatch(/NOT EXISTS \(SELECT 1 FROM .*retrabalho_despesa/);
});
