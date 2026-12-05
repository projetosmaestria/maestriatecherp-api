/*
 * Regras puras do faturamento do pedido de venda (etapa 1 do faturamento de saída): quantidade a faturar, parcelas da
 * nota, documento do título, situação do pedido depois de faturar e depois de excluir a nota, e o número pela série.
 * Rodar: npx jest test/vendas/faturar_pedido_regras
 */
const r = require('../../services/vendas/faturar_pedido/regras');
const { regraNumero } = require('../../services/financeiro/nota_nucleo');

describe('quantidade do produto', () => {
	const item = { QUANTIDADE: 10, QTDE_MOV: 3, QTDE_SEPARADA: 4, APROVADO: 'A' };
	test('sem conferir separação: o saldo', () => expect(r.quantidadeProduto(item)).toBe(7));
	test('conferindo a separação: a separada', () => expect(r.quantidadeProduto(item, { verificaSeparacao: true })).toBe(4));
	test('separada maior que o saldo fica no saldo', () => expect(r.quantidadeProduto({ ...item, QTDE_SEPARADA: 20 }, { verificaSeparacao: true })).toBe(7));
	test('repasse (D) vai pelo saldo', () => expect(r.quantidadeProduto({ ...item, APROVADO: 'D' }, { verificaSeparacao: true })).toBe(7));
	test('tipo que não movimenta estoque vai pelo saldo', () => expect(r.quantidadeProduto(item, { verificaSeparacao: true, movimentaEstoque: false })).toBe(7));
	test('saldo nunca negativo', () => expect(r.saldo({ QUANTIDADE: 1, QTDE_MOV: 2 })).toBe(0));
});

describe('quantidade informada', () => {
	test('vazia = máximo', () => expect(r.quantidadeInformada('', 5, 'Item 1')).toEqual({ quantidade: 5 }));
	test('com vírgula', () => expect(r.quantidadeInformada('2,5', 5, 'Item 1')).toEqual({ quantidade: 2.5 }));
	test('acima do máximo é erro', () => expect(r.quantidadeInformada(6, 5, 'Item 1').erro).toMatch(/passa do que falta/));
	test('negativa é erro', () => expect(r.quantidadeInformada(-1, 5, 'Item 1').erro).toMatch(/inválida/));
});

test('documento do título como o desktop', () => {
	expect(r.documentoTitulo('NF', 14, 1, 3)).toBe('NF-000000014/01-03');
	expect(r.documentoTitulo('', 5, 2, 2)).toBe('000000005/02-02');
});

describe('cobrança do frete na 1ª parcela', () => {
	const extras = { frete: 10, seguro: 2, outras: 3, st: 4, ipi: 5, icmsRecolhido: 1 };
	test.each([[0, 25], [1, 0], [2, 10], [3, 3], [4, 2], [5, 10]])('modo %i', (modo, esperado) => expect(r.valorNaPrimeira(modo, extras)).toBe(esperado));
});

describe('parcelas da nota', () => {
	const pedido = [
		{ CODIGO: 1, VALOR: 50, VENCIMENTO: '2026-12-10', TIPO_RECEB: 2 },
		{ CODIGO: 2, VALOR: 50, VENCIMENTO: '2027-01-10', TIPO_RECEB: 2 },
	];
	test('total igual: valores do pedido', () => {
		const p = r.parcelasDaNota(pedido, { totalNota: 100 });
		expect(p.regerada).toBe(false);
		expect(p.parcelas.map((x) => x.valor)).toEqual([50, 50]);
	});
	test('total diferente: repartido, centavos na última', () => {
		const p = r.parcelasDaNota([...pedido, { CODIGO: 3, VALOR: 50, VENCIMENTO: '2027-02-10' }], { totalNota: 100, cobrancaFrete: 1 });
		expect(p.regerada).toBe(true);
		expect(p.parcelas.map((x) => x.valor)).toEqual([33.33, 33.33, 33.34]);
	});
	test('frete inteiro na 1ª (modo 2)', () => {
		const p = r.parcelasDaNota(pedido, { totalNota: 110, cobrancaFrete: 2, extras: { frete: 10 } });
		expect(p.parcelas.map((x) => x.valor)).toEqual([60, 50]);
	});
	test('vencimento deslocado', () => {
		const p = r.parcelasDaNota(pedido, { totalNota: 100, deslocarDias: 5 });
		expect(p.parcelas[0].vencimento).toBe('2026-12-15');
	});
	test('sem parcelas: vazio', () => expect(r.parcelasDaNota([], { totalNota: 10 }).parcelas).toEqual([]));
});

describe('situação do pedido', () => {
	test('tudo faturado: FI', () => expect(r.situacaoDepois([{ APROVADO: 'A', QUANTIDADE: 2, QTDE_MOV: 2, QTDE_FATURADA: 2 }], [])).toBe('FI'));
	test('parte: FP', () => expect(r.situacaoDepois([{ APROVADO: 'A', QUANTIDADE: 2, QTDE_MOV: 1, QTDE_FATURADA: 1 }], [])).toBe('FP'));
	test('serviço por movimentar: FP', () => expect(r.situacaoDepois([], [{ APROVADO: 'A', QUANTIDADE: 1, QTDE_MOV: 0 }])).toBe('FP'));
	test('excluir a única nota: AI', () => expect(r.situacaoAposExclusao([{ APROVADO: 'A', QUANTIDADE: 2, QTDE_MOV: 0, QTDE_FATURADA: 0 }], [])).toBe('AI'));
	test('excluir com item reprovado: AP', () => expect(r.situacaoAposExclusao([{ APROVADO: 'A', QUANTIDADE: 2, QTDE_MOV: 0 }, { APROVADO: 'R', QUANTIDADE: 1 }], [])).toBe('AP'));
	test('excluir com outra nota faturada: FP', () => expect(r.situacaoAposExclusao([{ APROVADO: 'A', QUANTIDADE: 2, QTDE_MOV: 1, QTDE_FATURADA: 1 }], [])).toBe('FP'));
	test('separação: N, P, I', () => {
		expect(r.situacaoSeparacao([{ QUANTIDADE: 2, QTDE_MOV: 0, QTDE_SEPARADA: 0 }])).toBe('N');
		expect(r.situacaoSeparacao([{ QUANTIDADE: 2, QTDE_MOV: 0, QTDE_SEPARADA: 1 }])).toBe('P');
		expect(r.situacaoSeparacao([{ QUANTIDADE: 2, QTDE_MOV: 0, QTDE_SEPARADA: 2 }])).toBe('I');
	});
});

describe('atualizar a situação (transacoes.SITUACAO_PEDIDO)', () => {
	test('A sempre', () => expect(r.atualizarSituacao({ SITUACAO_PEDIDO: 'A' }, false)).toBe(true));
	test('N nunca', () => expect(r.atualizarSituacao({ SITUACAO_PEDIDO: 'N' }, true)).toBe(false));
	test('P conforme a resposta', () => {
		expect(r.atualizarSituacao({ SITUACAO_PEDIDO: 'P' })).toBe(true);
		expect(r.atualizarSituacao({ SITUACAO_PEDIDO: 'P' }, false)).toBe(false);
	});
	test('EXCLUIR_PEDIDO atualiza', () => expect(r.atualizarSituacao({ SITUACAO_PEDIDO: 'N', EXCLUIR_PEDIDO: 'S' })).toBe(true));
});

describe('número da nota pela série (NUM_AUTO)', () => {
	test('0: próximo', () => expect(regraNumero({ numAuto: '0', ultNf: 13 })).toMatchObject({ numero: 14, atualizarSerie: true }));
	test('1: código do pedido', () => expect(regraNumero({ numAuto: '1', ultNf: 13, pedido: 702 }).numero).toBe(702));
	test('2: sugerido, pode trocar', () => expect(regraNumero({ numAuto: '2', ultNf: 13, informado: 20 }).numero).toBe(20));
	test('3: digitado obrigatório e não atualiza a série', () => {
		expect(regraNumero({ numAuto: '3', ultNf: 13 }).erro).toMatch(/Informe o número/);
		expect(regraNumero({ numAuto: '3', ultNf: 13, informado: 50 })).toMatchObject({ numero: 50, atualizarSerie: false });
	});
});
