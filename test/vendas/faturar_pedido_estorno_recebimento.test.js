/*
 * Estorno/exclusão de uma nota da ordem de recebimentos (20/12/2026, docs/ordem_faturamento/03_recebimentos_cancelar.md):
 * a nota não consumiu as quantidades nem mudou a situação do pedido, então só os vínculos saem e só a parcela do título
 * da nota é liberada (par_orca.FATURADO = 'N'). Nota de pedido comum continua devolvendo quantidades e situação.
 * Rodar: npx jest test/vendas/faturar_pedido_estorno_recebimento
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockBanco = { recebimento: true, direto: false, sql: [] };
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		mockBanco.sql.push({ sql, r: opcoes.replacements || {} });
		if (/FROM teste_principal\.pedidos_nf pn/.test(sql)) return [{ PEDIDO: 7, TIPO: '1' }];
		if (/JOIN teste_principal\.ordens_fatur o ON o\.CODIGO = fo\.ORDEM/.test(sql)) return mockBanco.recebimento ? [{ x: 1 }] : [];
		if (/FROM teste_financeiro\.ct_receb cr WHERE cr\.CHAVE_MVTO/.test(sql)) return mockBanco.direto ? [{ x: 1 }] : [];
		if (/FROM teste_financeiro\.ct_receb r\s+JOIN teste_principal\.par_orca po/.test(sql)) return [{ CODIGO: 1001 }];
		if (/FROM teste_principal\.itens_ped_fatur/.test(sql)) return [{ SEQUENCIA: 1, PROD_SERV: 'S', QTDE_MOV: 0, QTDE_FATURADA: 0 }];
		return [];
	}),
}));
jest.mock('../../services/estoque/lotes', () => ({ estornarLotesPedido: jest.fn(async () => {}) }));
jest.mock('../../services/financeiro/baixa/banco', () => ({ PRI: () => 'teste_principal', PUB: () => 'teste_publico', FIN: () => 'teste_financeiro' }));

const estorno = require('../../services/vendas/faturar_pedido/estorno');
const executou = (re) => mockBanco.sql.some((x) => re.test(x.sql));

beforeEach(() => { mockBanco.sql = []; mockBanco.recebimento = true; mockBanco.direto = false; });

test('nota de recebimento: libera só a parcela do título e não recalcula o pedido', async () => {
	const r = await estorno.devolverPedidos(901, {});
	expect(r).toEqual([{ pedido: 7, situacao: null }]);
	expect(executou(/DELETE FROM teste_principal\.itens_ped_fatur/)).toBe(true);
	const parcela = mockBanco.sql.find((x) => /UPDATE teste_principal\.par_orca SET FATURADO = 'N' WHERE CODIGO IN/.test(x.sql));
	expect(parcela.r.parcelas).toEqual([1001]);
	expect(executou(/par_orca SET FATURADO = 'N' WHERE ORCAMENTO/)).toBe(false);
	expect(executou(/UPDATE teste_principal\.cad_orca SET SITUACAO/)).toBe(false);
	expect(executou(/UPDATE teste_principal\.(pro|ser)_orca/)).toBe(false);
	expect(executou(/DELETE FROM teste_principal\.pedidos_nf WHERE NF = :nota/)).toBe(true);
});

test('nota de pedido comum: devolve as quantidades, recalcula a situação e libera as parcelas do pedido', async () => {
	mockBanco.recebimento = false;
	await estorno.devolverPedidos(902, {});
	expect(executou(/UPDATE teste_principal\.ser_orca/)).toBe(true);
	expect(executou(/UPDATE teste_principal\.cad_orca SET SITUACAO/)).toBe(true);
	expect(executou(/par_orca SET FATURADO = 'N' WHERE ORCAMENTO = :pedido/)).toBe(true);
});

test('nota gerada direto do título (sem ordem): o título recebido é desligado antes de os vínculos sumirem da nota', async () => {
	mockBanco.recebimento = false;
	mockBanco.direto = true;
	expect(await estorno.devolverPedidos(903, {})).toEqual([{ pedido: 7, situacao: null }]);
	// Quem exclui a nota apaga os títulos que ainda apontam para ela: o recebido não pode estar entre eles
	const desliga = mockBanco.sql.find((x) => /UPDATE teste_financeiro\.ct_receb SET CHAVE_MVTO = 0/.test(x.sql));
	expect(desliga.r).toEqual({ nota: 903 });
	expect(executou(/UPDATE teste_principal\.(pro|ser)_orca/)).toBe(false);
	expect(executou(/par_orca SET FATURADO = 'N' WHERE ORCAMENTO/)).toBe(false);
});

test('nota de pedido comum não desliga os títulos (são apagados com ela)', async () => {
	mockBanco.recebimento = false;
	await estorno.devolverPedidos(904, {});
	expect(executou(/ct_receb SET CHAVE_MVTO = 0/)).toBe(false);
});
