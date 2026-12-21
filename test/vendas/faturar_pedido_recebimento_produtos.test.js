/*
 * Núcleo do faturar pedido no modo da ordem de recebimentos com produtos (20/12/2026,
 * docs/ordem_faturamento/03_recebimentos_cancelar.md), sem banco:
 *  - o produto entra com a quantidade inteira mesmo sem separação e sem setor (a transação confere a separação);
 *  - o item é gravado pela rotina única com a transação sem movimentar estoque nem saldo (ENT_SAI 'X'), sem lotes;
 *  - o pedido não muda: itens_ped_fatur com quantidade zero (produto e serviço), sem UPDATE de pro_orca/ser_orca nem
 *    da situação; aviso de que o estoque não foi movimentado;
 *  - fora do modo recebimento, o mesmo pedido exige a separação (nada muda no faturar comum).
 * Rodar: npx jest test/vendas/faturar_pedido_recebimento_produtos
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockTr = { CODIGO: 1, NOME: 'VENDA', ENT_SAI: 'S', TIPO: 'V', ATIVA: 'S', PRODUTOS: 'S', SERVICOS: 'S', MOV_ESTOQUE: 'SSSSSSSSSS', GERA_FINANCEIRO: 'S', CENTRO_CUSTO: 10, SETOR: 0, VERIF_SEPAR_PROD: 'S', TOTAL_NF: 'A' };
const mockSerie = { CODIGO: 1, NOME: 'NF', FILIAL: 1, MAX_VEND: 0, MODELO: '55' };
const mockForma = { CODIGO: 3, DESCRICAO: '30/60 dias', NUM_PARCELAS: 2, INTERVALO: 30, DIAS_ENTRADA: 30, ATIVO: 'S' };
const mockBanco = { chamadas: [], carregados: {} };

jest.mock('../../services/financeiro/baixa/banco', () => ({
	PRI: () => 'teste_principal', PUB: () => 'teste_publico', FIN: () => 'teste_financeiro',
	consultar: jest.fn(async (sql, r) => {
		mockBanco.chamadas.push({ sql, r });
		if (/plano_financeiro/.test(sql)) return [{ NOME: 'VENDAS', ATIVO: 'S' }];
		if (/FROM teste_principal\.pro_orca WHERE ORCAMENTO/.test(sql)) return [{ APROVADO: 'A', QUANTIDADE: 10, QTDE_MOV: 10, QTDE_FATURADA: 10, QTDE_SEPARADA: 0 }];
		if (/FROM teste_principal\.ser_orca WHERE ORCAMENTO/.test(sql)) return [];
		if (/FROM teste_principal\.cad_nf WHERE CODIGO/.test(sql)) return [{ VALOR_FRETE: 0 }];
		return [];
	}),
	executar: jest.fn(async (sql, r) => { mockBanco.chamadas.push({ sql, r }); return [0, 1]; }),
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), transaction: jest.fn(async (rotina) => rotina({})), define: jest.fn(() => ({})) }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []), define: jest.fn(() => ({})) }));
jest.mock('../../models/financeiro/faturamentos', () => ({ create: jest.fn(async (cab) => { mockBanco.cabecalho = cab; return { codigo: 9001 }; }) }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn(async () => [{ codigo: 50, contr_lote_serie: 'N' }, { codigo: 60, contr_lote_serie: 'N' }]) }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(async () => ({ ent_sai: 'S', mov_estoque: 'SSSSSSSSSS' })) }));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn() }));
jest.mock('../../services/financeiro/nota_nucleo', () => {
	const real = jest.requireActual('../../services/financeiro/nota_nucleo');
	return {
		...real,
		hojeLocal: () => ({ data: '2026-12-06', hora: '10:00:00', competencia: '12/2026' }),
		numeroDaSerie: jest.fn(async () => ({ numero: 15 })),
		gravarItem: jest.fn(async () => ({ avisos: [] })),
	};
});
jest.mock('../../services/fiscal/tributacao/nota', () => ({ gravarTributos: jest.fn(async () => ({ total: 100, avisos: [] })), colunasDigitadas: jest.fn() }));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({ validar: jest.fn(async () => []), listar: jest.fn(async () => []) }));
jest.mock('../../services/estoque/balanco', () => ({ conferirItens: jest.fn(async () => []) }));
jest.mock('../../services/estoque/lotes', () => ({ faturarLotesPedido: jest.fn(async () => 0), estornarLotesPedido: jest.fn(async () => 0) }));
jest.mock('../../services/financeiro/agrupamento', () => ({ comTrava: jest.fn(async (_t, f) => f()) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/nota_saida_nucleo', () => {
	const real = jest.requireActual('../../services/vendas/nota_saida_nucleo/regras');
	return {
		regras: real, colunas: { inserir: jest.fn(async () => 1) },
		gravarTitulosReceber: jest.fn(async (_t, p) => p.parcelas.map((x, i) => ({ codigo: i + 1, parcela: x.parcela, valor: x.valor, vencimento: x.vencimento, documento: `NF-${x.parcela}` }))),
		gravarVendedores: jest.fn(async (_t, _n, v) => v), conferirCredito: jest.fn(async () => null), avisosCredito: () => [],
		datasDeCompra: jest.fn(async () => {}), gerarComissoes: jest.fn(async () => ({ avisos: [] })), ErroCredito: class extends Error {},
	};
});
jest.mock('../../services/vendas/faturar_pedido/dados', () => {
	const real = jest.requireActual('../../services/vendas/faturar_pedido/dados');
	return {
		...real,
		transacao: jest.fn(async () => mockTr), serie: jest.fn(async () => mockSerie), forma: jest.fn(async (c) => (Number(c) === 3 ? mockForma : null)),
		cliente: jest.fn(async () => ({ CODIGO: 2, FIS_JUR: 'J' })), nomesClientes: jest.fn(async () => new Map([[2, 'Cliente Dois'], [8, 'Cliente Oito']])),
		tipoRecebimentoCliente: jest.fn(async () => 0), parcelasSeparadas: jest.fn(async () => false), colunas: jest.fn(async () => new Set(['VALOR_FRETE', 'ERRO_GRAV', 'FORMA_PAGAMENTO'])),
		pedido: jest.fn(async (c) => (mockBanco.carregados[c] ? mockBanco.carregados[c].pedido : null)),
		carregar: jest.fn(async (c) => mockBanco.carregados[c] || null),
	};
});

const { faturar } = require('../../services/vendas/faturar_pedido/gravacao');
const regras = require('../../services/vendas/faturar_pedido/regras');
const nucleoSaida = require('../../services/vendas/nota_saida_nucleo');
const nucleo = require('../../services/financeiro/nota_nucleo');
const auditoria = require('../../utils/auditoria');


const pedido = (codigo) => ({
	pedido: { CODIGO: codigo, TIPO: '1', SITUACAO: 'FI', FILIAL: 1, TRANSACAO: 1, SETOR: 0, CLIENTE: 2, CLIENTE_FINANC: 0, FORMA_PAGAMENTO: 3, VENDEDOR: 3, TOTAL_GERAL: 100, DATA_CADASTRO: '2026-12-01' },
	produtos: [{ SEQUENCIA: 1, PRODUTO: 50, APROVADO: 'A', QUANTIDADE: 4, QTDE_MOV: 0, QTDE_SEPARADA: 0, UNITARIO: 25, DESCONTO: 0, TIPO_PRODUTO: 0 }],
	servicos: [{ SEQUENCIA: 1, SERVICO: 8, APROVADO: 'A', QUANTIDADE: 1, QTDE_MOV: 0, UNITARIO: 0.01, DESCONTO: 0 }],
	parcelas: [{ CODIGO: 70, PARCELA: 1, VALOR: 100, VENCIMENTO: '2026-12-30', TIPO_RECEB: 2 }], lotes: [],
	vendedores: [3], empresa: {}, parametros: {},
});
const sqls = (re) => mockBanco.chamadas.filter((c) => re.test(c.sql));
const ganchosRecebimento = () => ({
	recebimento: true, aceitaContrato: true,
	titulos: jest.fn(async () => ({ titulos: [{ codigo: 11, ligado: true }], regerada: false, avisos: [] })),
	aposGravar: jest.fn(async () => {}),
});

beforeEach(() => {
	mockBanco.chamadas = [];
	mockBanco.carregados = { 7: pedido(7) };
	nucleo.gravarItem.mockClear();
});

test('modo recebimento: produto sem separação nem setor entra inteiro, sem movimentar estoque, e o pedido não muda', async () => {
	const g = ganchosRecebimento();
	const r = await faturar([7], { serie: 1 }, { req: { userId: 5 }, ganchos: g });
	expect(r.nota).toBe(9001);
	expect(nucleo.gravarItem).toHaveBeenCalledTimes(1);
	const arg = nucleo.gravarItem.mock.calls[0][0];
	expect(arg.item).toMatchObject({ produtoId: 50, quantidade: 4, unitario: 25 });
	expect(arg.item.lotes).toBeUndefined();
	expect(arg.transacao.mov_estoque).toMatch(/^N+$/);
	expect(arg.transacao.mov_saldo).toBe('N');
	expect(arg.transacao.ent_sai).toBe('S');
	const itens = sqls(/INSERT INTO teste_principal\.itens_ped_fatur/);
	expect(itens.map((x) => x.r)).toEqual([{ pedido: 7, nf: 9001, seq: 1, tipo: 'P' }, { pedido: 7, nf: 9001, seq: 1, tipo: 'S' }]);
	expect(itens[0].sql).toMatch(/:tipo, 0, 0\)/);
	expect(sqls(/UPDATE teste_principal\.(pro_orca|ser_orca)/)).toHaveLength(0);
	expect(sqls(/UPDATE teste_principal\.cad_orca SET/)).toHaveLength(0);
	expect(r.avisos).toEqual(expect.arrayContaining([expect.stringMatching(/sem movimentar o estoque/)]));
	expect(g.aposGravar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ nota: 9001, total: 100 }));
});

test('faturar comum (sem o modo recebimento): o mesmo produto sem separação não é faturado', async () => {
	mockBanco.carregados[7].pedido.SITUACAO = 'AI';
	mockBanco.carregados[7].servicos = [];
	await expect(faturar([7], { serie: 1 }, { req: { userId: 5 } })).rejects.toThrow(/os produtos do pedido ainda não foram separados/);
	expect(nucleo.gravarItem).not.toHaveBeenCalled();
});
