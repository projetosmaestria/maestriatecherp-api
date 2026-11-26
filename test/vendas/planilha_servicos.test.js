/*
 * Testes da Planilha de Serviços (services/vendas/planilha_servicos/regras), sem banco: linhas, cabeçalho, situação,
 * bloqueios das ações e o cálculo dos tributos do pedido. O cálculo foi conferido com os pedidos gravados pelo desktop
 * na rstelecom (226 de 226 iguais) e o ciclo importar → gerar → recalcular → lote → excluir foi testado no aguia em
 * transação desfeita.
 * Rodar: npx jest test/vendas/planilha_servicos
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/planilha_servicos/regras');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const linha = ['ALTAS - FTTX', 'pr', 'Arapongas', 'Norte', 'FTTX 2026', 'C-77', 5101781943, '10', '23.017,24', '2'];

describe('linhas e cabeçalho', () => {
	test('linha da planilha (A..J)', () => {
		expect(regras.normalizarLinha(linha, 2)).toMatchObject({
			linha: 2, servico: 'ALTAS - FTTX', estado: 'PR', cidade: 'ARAPONGAS', centro_custo: 'NORTE', pedido: '5101781943', item_pedido: '10', valor: 23017.24, cliente: '2', erros: [],
		});
		expect(regras.normalizarLinha(['X', 'PR', '', '', '', '', '', '', 0], 3).erros).toEqual(['coluna CIDADE vazia', 'coluna PEDIDO vazia', 'valor zerado ou inválido']);
		// COD_EXTERNO e COD_SITE do pedido são numéricos
		const l = regras.normalizarLinha(['X', 'PR', 'LONDRINA', '', '', 'C-77', 'P-1', '10', 5], 4);
		expect(l.erros).toEqual(['pedido "P-1" não é numérico (vai para o código externo do pedido)']);
		expect(l.avisos).toEqual(['contrato "C-77" não é numérico: fica só nas observações do pedido']);
	});
	test('ignora linha sem serviço e acusa pedido + item repetido', () => {
		const l = regras.lerLinhas({ linhas: [linha, ['', 'PR'], linha, [...linha.slice(0, 7), '20', '1,00', '2']] });
		expect(l).toHaveLength(3);
		expect(l[1].erros).toEqual(['pedido 5101781943 item 10 repetido (linha 2)']);
		expect(l[2].erros).toEqual([]);
		expect(falha(() => regras.lerLinhas({ linhas: [['', 'x']] })).status).toBe(422);
	});
	test('cabeçalho: as mensagens do desktop', () => {
		const e = falha(() => regras.normalizarCabecalho({}));
		expect(e.message).toMatch(/empresa\/filial/);
		expect(e.message).toMatch(/cliente/);
		expect(e.message).toMatch(/tipo de recebimento/);
		expect(e.message).toMatch(/vencimento/);
		expect(regras.normalizarCabecalho({ empresa: 1, cliente: 2, tipo_recebimento: 6, vencimento: '2027-01-14' })).toMatchObject({ empresa: 1, vencimento: '2027-01-14', arquivo: 'planilha.xlsx' });
	});
});

describe('situação e bloqueios', () => {
	const aberto = { codigo: 1, situacao: 'AI', lote: 0, ordem: 0, nfse: [] };
	test('situação deduzida', () => {
		expect(regras.situacao({ gerou: 'N' }, [])).toBe('N');
		expect(regras.situacao({ gerou: 'P', lote: 0 }, [aberto])).toBe('P');
		expect(regras.situacao({ gerou: 'P', lote: 0 }, [{ ...aberto, lote: 9 }])).toBe('L');
		expect(regras.situacao({ gerou: 'P', lote: 9 }, [{ ...aberto, nfse: ['A'] }])).toBe('F');
		expect(regras.situacao({ gerou: 'P', lote: 0 }, [{ ...aberto, nfse: ['C'] }])).toBe('P');
	});
	test('aberta: só alterar, excluir e gerar', () => {
		const e = { gerou: 'N', lote: 0, pedidos: [] };
		expect(regras.bloqueios('alterar', e)).toEqual([]);
		expect(regras.bloqueios('gerar', e)).toEqual([]);
		expect(regras.bloqueios('excluir', e)).toEqual([]);
		expect(regras.bloqueios('recalcular', e)).toEqual(['gere os pedidos antes de recalcular']);
		expect(regras.bloqueios('lote', e)).toEqual(['gere os pedidos antes de formar o lote']);
	});
	test('com pedidos: lote, faturamento e NFS-e impedem', () => {
		const p = { gerou: 'P', lote: 0, pedidos: [aberto] };
		expect(regras.bloqueios('alterar', p)).toEqual(['os pedidos já foram gerados']);
		expect(regras.bloqueios('excluir', p)).toEqual([]);
		expect(regras.bloqueios('recalcular', p)).toEqual([]);
		expect(regras.bloqueios('lote', p)).toEqual([]);
		const emLote = { gerou: 'P', lote: 9, pedidos: [{ ...aberto, lote: 9 }] };
		expect(regras.bloqueios('excluir', emLote)).toEqual(['há pedidos no lote de faturamento 9']);
		expect(regras.bloqueios('lote', emLote)).toEqual(['a planilha já está no lote 9']);
		const faturado = { gerou: 'P', lote: 0, pedidos: [{ ...aberto, situacao: 'FI', ordem: 3 }] };
		expect(regras.bloqueios('recalcular', faturado)[0]).toMatch(/faturados/);
		expect(regras.bloqueios('excluir', faturado)[0]).toMatch(/faturados/);
		const nota = { gerou: 'P', lote: 0, pedidos: [{ ...aberto, nfse: ['A', 'C'] }] };
		expect(regras.bloqueios('excluir', nota)[0]).toMatch(/NFS-e emitida/);
	});
});

describe('calcularPedido', () => {
	const regra = (aliquota, reter) => ({ regraId: 8, aliquota, reter, codigoServicoMunicipio: '0703', codigoBeneficioMunicipio: '' });
	test('pedido 4256 da rstelecom: 50% de serviço, ISS 4% retido, INSS 11%', () => {
		const c = regras.calcularPedido([{ id: 1, valor: 23017.24, servico: 7, itemPedido: '10', percServico: 50, percMaterial: 50, regra: regra(4, true) }], 11);
		expect(c.totais).toEqual({ totalServicos: 23017.24, base: 11508.62, iss: 460.34, issRetido: 460.34, inss: 1265.95, totalGeral: 21290.95, parcela: 21290.95 });
		expect(c.servicos).toEqual([
			{ servico: 7, unitario: 11508.62, complemento: '10', regra: 8, aliquota: 4, reter: 'S' },
			{ servico: 7, unitario: 11508.62, complemento: 'FORNECIMENTO DE MATERIAL', regra: 0, aliquota: 0, reter: 'N' },
		]);
		expect(c.campoExtra2).toBe('FORNECIMENTO DE MATERIAL');
		expect(c.codigoServicoMunicipio).toBe('0703');
	});
	test('vários itens: base do pedido é a soma (o desktop gravava a do último) e ISS não retido não desconta', () => {
		const c = regras.calcularPedido([
			{ id: 1, valor: 1000, servico: 7, itemPedido: '10', percServico: 0, regra: regra(5, false) },
			{ id: 2, valor: 500, servico: 7, itemPedido: '20', percServico: 60, percMaterial: 0, regra: regra(2, true) },
		], 11);
		expect(c.totais).toMatchObject({ totalServicos: 1500, base: 1300, iss: 56, issRetido: 6, inss: 143, totalGeral: 1351 });
		expect(c.servicos).toHaveLength(2);
		expect(c.atualizacoes.map((a) => a.base)).toEqual([1000, 300]);
	});
});
