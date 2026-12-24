/*
 * Locação por número de série (produtos_locados) gravada pela API, sem banco: services/estoque/locacao_serie.js, a
 * gravação da nota (services/financeiro/faturamento_entrada.js) e a exclusão (services/financeiro/faturamento_exclusao.js).
 * Regras do NF.pas/ExcluirFatur do desktop com as decisões de 29/11/2026 (data da nota, devolução só da locação aberta
 * mais recente, avisos sem bloquear). Rodar: npx jest test/estoque/locacao_serie
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockEstado = { aberta: null, chamadas: [] };

// Conta corrente do vendedor: testada em test/vendas/conta_corrente_vendedor_faturamento.test.js
jest.mock('../../services/vendas/conta_corrente_vendedor/faturamento', () => ({
	lancar: jest.fn(async () => ({ lancamentos: [], avisos: [] })), estornar: jest.fn(async () => ({ lancamentos: [], excluidos: [] })), registrarLogs: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		mockEstado.chamadas.push({ sql, r: opcoes.replacements || {} });
		if (/information_schema\.TABLES/.test(sql)) return [{ s: 'teste_principal', t: 'produtos_locados' }];
		if (/FROM teste_publico\.lotes_series/.test(sql)) return (opcoes.replacements.codigos || []).map((c) => ({ CODIGO: c, SERIE: `S${c}`, LOTE: '' }));
		if (/FROM teste_principal\.produtos_locados pl/.test(sql)) return mockEstado.aberta ? [mockEstado.aberta] : [];
		if (/unid_prod/.test(sql)) return [{ CODIGO: 11, PRODUTO: 50, ITEM: 1, SIGLA: 'UN', DESCRICAO: 'UNIDADE', FATOR_QTDE: '1', FATOR_VAL: '1', PADR_ENT: 'S', PADR_SAI: 'S', FRACIONAVEL: 'S' }];
		if (/CONTR_LOTE_SERIE FROM/.test(sql)) return [{ CONTR_LOTE_SERIE: 'S' }];
		if (/SELECT CODIGO FROM teste_principal\.mvto_produtos/.test(sql)) return [{ CODIGO: 900 }];
		if (/cad_nf_fotos/.test(sql)) return [];
		if (/balancos|corretor_estoque/.test(sql)) return [];
		if (/FROM \S*series[\s\S]*FOR UPDATE/.test(sql)) return [{ CODIGO: 1, NOME: 'NF', NUM_AUTO: '0', ULT_NF: 10, REPETIR: 'NAO', ORIGEM: 'P' }];
		if (/cad_nf WHERE SERIE/.test(sql)) return [];
		return [{ CODIGO: 1 }];
	}),
	transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } })),
}));
jest.mock('../../models/financeiro/faturamentos', () => ({ create: jest.fn(async (c) => ({ codigo: 777, dt_saida_entrada: c.dt_saida_entrada })) }));
jest.mock('../../models/geral/series', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ult_nf: 10 })), update: jest.fn() }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn() }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ver_repetido: 'N', decimal_prod_qtde: 7 })) }));
jest.mock('../../models/compra/fornecedor', () => ({ findOne: jest.fn(async () => ({ codigo: 9 })) }));
jest.mock('../../models/geral/cliente', () => ({ findOne: jest.fn(async () => ({ codigo: 9 })) }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn(async () => [{ codigo: 50, descricao: 'BETONEIRA', tipo: 0, mov_saldo: 'N', custo_medio: 1, ult_custo: 1, indexado: 'N', contr_lote_serie: 'S' }]) }));
jest.mock('../../services/fiscal/tributacao/nota', () => ({
	...jest.requireActual('../../services/fiscal/tributacao/nota'),
	gravarTributos: jest.fn(async () => ({ total: 0, totais: {}, avisos: [] })),
}));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn() }));
jest.mock('../../services/precos', () => ({ notaEntrada: { querAtualizarMedio: () => true, recalculaMedio: () => false, aplicar: jest.fn(async () => ({ produtos: [], avisos: [] })) }, bloqueio: { transacaoConfere: () => false, conferir: jest.fn(async () => []), marcarPelaNota: jest.fn(async () => []) } }));
jest.mock('../../services/estoque/movimento', () => ({
	movimentar: jest.fn(async () => ({ codigo: 1, lotes: [{ lote_serie: 41, quantidade: 1 }, { lote_serie: 42, quantidade: 1 }] })),
	estornarVarios: jest.fn(async () => {}),
}));
jest.mock('../../services/financeiro/rastreabilidade_nfe', () => ({ gravarDoItem: jest.fn(async () => ({})) }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v }));

const Transacoes = require('../../models/geral/transacoes');
const locacao = require('../../services/estoque/locacao_serie');
const { gravar } = require('../../services/financeiro/faturamento_entrada');
const { excluir } = require('../../services/financeiro/faturamento_exclusao');

const transacao = (extra) => ({ codigo: 40, produtos: 'S', ent_sai: 'S', mov_estoque: 'SSSSSSSSSS', mov_saldo: 'N', gera_financeiro: 'N', setor: 1, tipo: 'O', decimal_prod_qtde: -1, controla_locacao_serie: 'S', ...extra });
const gravacoes = () => mockEstado.chamadas.filter((c) => /^\s*(INSERT|UPDATE|DELETE)[\s\S]*produtos_locados/.test(c.sql));
const corpo = { filial: 1, serie: 1, transacao: 40, cli_for: 'C', codigo_cli_for: 9, setor: 1, dt_saida_entrada: '2026-11-20', itens: [{ produto_id: 50, quantidade: 2, valor_unitario: 100, lotes: [{ lote_serie_id: 41, quantidade: 1 }, { lote_serie_id: 42, quantidade: 1 }] }] };

beforeEach(() => { mockEstado.aberta = null; mockEstado.chamadas = []; });

test('transação sem o controle, item que não movimenta estoque ou sem lotes: não grava nada', async () => {
	const lotes = [{ lote_serie: 41 }];
	expect((await locacao.registrarItem({ nota: 1, entSai: 'S', transacao: { controla_locacao_serie: 'N' }, lotes })).avisos).toEqual([]);
	expect((await locacao.registrarItem({ nota: 1, entSai: 'X', transacao: { controla_locacao_serie: 'S' }, lotes })).avisos).toEqual([]);
	expect((await locacao.registrarItem({ nota: 1, entSai: 'S', transacao: { controla_locacao_serie: 'S' }, lotes: [] })).avisos).toEqual([]);
	expect(mockEstado.chamadas).toHaveLength(0);
});

test('saída: uma locação por série com a data da nota; série repetida no item grava uma vez', async () => {
	const r = await locacao.registrarItem({ nota: 500, entSai: 'S', transacao: { controla_locacao_serie: 'S' }, lotes: [{ lote_serie: 41 }, { loteSerie: 41 }, { lote_serie: 42 }], data: '2026-11-20' });
	expect(r.avisos).toEqual([]);
	const ins = gravacoes();
	expect(ins).toHaveLength(2);
	expect(ins[0].sql).toMatch(/INSERT INTO teste_principal\.produtos_locados \(SERIE, CHAVE_MVTO_LOCACAO, DATA_LOCACAO\)/);
	expect(ins[0].sql).toMatch(/ON DUPLICATE KEY UPDATE/);
	expect(ins.map((c) => c.r)).toEqual([{ serie: 41, chave: 500, dia: '2026-11-20' }, { serie: 42, chave: 500, dia: '2026-11-20' }]);
});

test('saída de série já locada: grava e avisa (sem bloquear)', async () => {
	mockEstado.aberta = { CODIGO: 7, CHAVE_MVTO_LOCACAO: 300, NUMERO_NF: 1234 };
	const r = await locacao.registrarItem({ nota: 500, entSai: 'S', transacao: { controla_locacao_serie: 'S' }, lotes: [{ lote_serie: 41 }], data: '2026-11-20', rotulo: 'Item 1' });
	expect(gravacoes()).toHaveLength(1);
	expect(r.avisos[0]).toMatch(/^Item 1: a série S41 já consta como locada na nota 1234/);
});

test('entrada: fecha só a locação aberta mais recente (nota não cancelada) com a data da nota', async () => {
	mockEstado.aberta = { CODIGO: 7, CHAVE_MVTO_LOCACAO: 300, NUMERO_NF: 1234 };
	const r = await locacao.registrarItem({ nota: 600, entSai: 'E', transacao: { controla_locacao_serie: 'S' }, lotes: [{ lote_serie: 41 }], data: '2026-11-25' });
	expect(r.avisos).toEqual([]);
	const busca = mockEstado.chamadas.find((c) => /FROM teste_principal\.produtos_locados pl/.test(c.sql));
	expect(busca.sql).toMatch(/CHAVE_MVTO_DEVOLUCAO = 0/);
	expect(busca.sql).toMatch(/CANCELADA, 'N'\) <> 'S'/);
	expect(busca.sql).toMatch(/ORDER BY pl\.DATA_LOCACAO DESC, pl\.CODIGO DESC\s+LIMIT 1\s+FOR UPDATE/);
	const [up] = gravacoes();
	expect(up.sql).toMatch(/SET CHAVE_MVTO_DEVOLUCAO = :chave, DATA_DEVOLUCAO = :dia\s+WHERE CODIGO = :codigo/);
	expect(up.r).toEqual({ chave: 600, dia: '2026-11-25', codigo: 7 });
});

test('entrada sem locação aberta: avisa e não grava', async () => {
	const r = await locacao.registrarItem({ nota: 600, entSai: 'E', transacao: { controla_locacao_serie: 'S' }, lotes: [{ lote_serie: 42 }] });
	expect(gravacoes()).toHaveLength(0);
	expect(r.avisos[0]).toMatch(/série S42 não tem locação em aberto/);
});

test('POST /faturamentos com transação de locação: registra pelos lotes da rotina de estoque e devolve os avisos', async () => {
	Transacoes.findOne.mockResolvedValue(transacao());
	const r = await gravar(corpo, { usuarioId: 1 });
	const ins = gravacoes();
	expect(ins.map((c) => c.r)).toEqual([{ serie: 41, chave: 777, dia: '2026-11-20' }, { serie: 42, chave: 777, dia: '2026-11-20' }]);
	expect(r.avisos).toEqual([]);
});

test('POST /faturamentos com transação sem o controle de locação: não grava', async () => {
	Transacoes.findOne.mockResolvedValue(transacao({ controla_locacao_serie: 'N' }));
	await gravar(corpo, { usuarioId: 1 });
	expect(gravacoes()).toHaveLength(0);
});

test('exclusão da nota: apaga as locações dela e reabre as devoluções que ela registrou', async () => {
	await excluir([{ codigo: 777 }], {});
	const g = gravacoes();
	expect(g[0].sql).toMatch(/DELETE FROM teste_principal\.produtos_locados WHERE CHAVE_MVTO_LOCACAO = :chave/);
	expect(g[1].sql).toMatch(/SET CHAVE_MVTO_DEVOLUCAO = 0, DATA_DEVOLUCAO = DEFAULT\s+WHERE CHAVE_MVTO_DEVOLUCAO = :chave/);
	expect(g.every((c) => c.r.chave === 777)).toBe(true);
});
