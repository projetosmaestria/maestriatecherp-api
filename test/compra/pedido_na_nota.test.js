/* Pedido de compra na nota de entrada (services/compra/pedido_na_nota.js): regras puras. */
const s = require('../../services/compra/pedido_na_nota');

const transacao = { ENT_SAI: 'E', TIPO: 'C', INTEGRACAO: 'P', VERIF_SEPAR_PROD: 'N', MOV_ESTOQUE: 'SSN', TIPOS_PROD: null };
const linha = (x = {}) => ({ ORDEM: 10, SEQUENCIA: 1, PRODUTO: 5, GRADE: 0, UNIDADE: 'CX', FATOR_QTDE: 12, QUANTIDADE: 10, QTDE_SEPARADA: 0, QTDE_MOV: 0, QTDE_FATURADA: 0, UNITARIO: 120, DESCONTO: 0, APROVADO: 'A', TIPO: 0, DESCRICAO: 'Lâmpada', ...x });
const item = (x = {}) => ({ numero: 1, produtoId: 5, quantidade: 4, unitario: 120, unid: { fatorQtde: 12 }, pedido: { codigo: 10, item: 1 }, ...x });
const conferir = (itens, { l = linha(), pedido = {}, t = transacao, ...extra } = {}) => s.conferirItens({
	itens, pedidos: new Map([[10, { CODIGO: 10, FILIAL: 1, FORNECEDOR: 6, SITUACAO: 'AI', ...pedido }]]), linhas: new Map([['10:1', l]]), transacao: t, filial: 1, fornecedor: 6, ...extra,
});

describe('disponível do item do pedido', () => {
	test('sem conferência obrigatória: o que falta receber', () => expect(s.disponivel(linha({ QTDE_MOV: 4 }), transacao)).toBe(6));
	test('recebido acima do pedido não fica negativo', () => expect(s.disponivel(linha({ QTDE_MOV: 12 }), transacao)).toBe(0));
	test('transação que confere a separação: só o conferido', () => {
		const t = { ...transacao, VERIF_SEPAR_PROD: 'S' };
		expect(s.disponivel(linha(), t)).toBe(0);
		expect(s.disponivel(linha({ QTDE_SEPARADA: 3 }), t)).toBe(3);
	});
	test('o conferido não passa do saldo, salvo com o parâmetro', () => {
		const t = { ...transacao, VERIF_SEPAR_PROD: 'S' };
		const l = linha({ QTDE_SEPARADA: 8, QTDE_MOV: 5 });
		expect(s.disponivel(l, t)).toBe(5);
		expect(s.disponivel(l, t, { acima: true })).toBe(8);
	});
	test('tipo que não movimenta estoque: desconta o faturado e não pede conferência', () => {
		expect(s.disponivel(linha({ TIPO: 2, QTDE_FATURADA: 7 }), { ...transacao, VERIF_SEPAR_PROD: 'S' })).toBe(3);
	});
});

test('desconto proporcional à quantidade que entra', () => expect(s.descontoProporcional(linha({ DESCONTO: 10 }), 3)).toBe(3));

describe('preço da nota contra o do pedido', () => {
	test('unidade diferente é convertida antes de comparar', () => {
		expect(s.compararPreco({ unitarioNota: 10, fatorNota: 1, unitarioPedido: 120, fatorPedido: 12, quantidade: 1 })).toEqual({ nota: 120, pedido: 120, diferente: false });
	});
	test('a partir de um centavo na quantidade é diferente', () => {
		expect(s.compararPreco({ unitarioNota: 1.001, fatorNota: 1, unitarioPedido: 1, fatorPedido: 1, quantidade: 5 }).diferente).toBe(false);
		expect(s.compararPreco({ unitarioNota: 1.001, fatorNota: 1, unitarioPedido: 1, fatorPedido: 1, quantidade: 10 }).diferente).toBe(true);
	});
});

describe('conferência dos itens ligados ao pedido', () => {
	test('recebimento parcial', () => {
		const r = conferir([item()]);
		expect(r.erros).toEqual([]);
		expect(r.avisos).toEqual([]);
		expect(r.baixas).toMatchObject([{ pedido: 10, item: 1, quantidade: 4, movimenta: true }]);
	});
	test('duas linhas da nota no mesmo item somam, cada uma na sua unidade', () => {
		const r = conferir([item(), item({ numero: 2, quantidade: 24, unitario: 10, unid: { fatorQtde: 1 } })]);
		expect(r.erros).toEqual([]);
		expect(r.baixas).toMatchObject([{ quantidade: 6, numeros: [1, 2] }]);
	});
	test('acima do saldo recusa; com o parâmetro, avisa', () => {
		expect(conferir([item({ quantidade: 11 })]).erros[0]).toMatch(/passa do saldo do pedido de compra 10 \(10 CX\)/);
		const r = conferir([item({ quantidade: 11 })], { permitirAcima: true });
		expect(r.erros).toEqual([]);
		expect(r.avisos[0]).toMatch(/mais que o saldo/);
	});
	test('acima do conferido recusa mesmo com o parâmetro', () => {
		const r = conferir([item()], { l: linha({ QTDE_SEPARADA: 3 }), t: { ...transacao, VERIF_SEPAR_PROD: 'S' }, permitirAcima: true });
		expect(r.erros[0]).toMatch(/conferido no recebimento/);
	});
	test('preço diferente avisa e não impede', () => {
		const r = conferir([item({ unitario: 125 })]);
		expect(r.erros).toEqual([]);
		expect(r.avisos[0]).toMatch(/preço diferente do pedido 10\. Nota R\$ 125,00, pedido R\$ 120,00 por CX/);
	});
	test.each([
		['outro fornecedor', { pedido: { FORNECEDOR: 7 } }, /outro fornecedor/],
		['outra empresa', { pedido: { FILIAL: 2 } }, /outra empresa/],
		['finalizado', { pedido: { SITUACAO: 'FI' } }, /finalizado/],
		['item reprovado', { l: linha({ APROVADO: 'R' }) }, /item aprovado/],
		['outro produto', { l: linha({ PRODUTO: 9 }) }, /não é o do item/],
		['grade', { l: linha({ GRADE: 3 }) }, /grade/],
	])('recusa: %s', (_, opcoes, texto) => {
		const r = conferir([item()], opcoes);
		expect(r.erros).toHaveLength(1);
		expect(r.erros[0]).toMatch(texto);
		expect(r.baixas).toEqual([]);
	});
	test('pedido sem empresa vale para qualquer uma', () => expect(conferir([item()], { pedido: { FILIAL: 0 } }).erros).toEqual([]));
});

describe('por que o item não vem para a nota', () => {
	test('pode vir', () => expect(s.motivoFora(linha(), transacao)).toBe(''));
	test('falta conferir', () => expect(s.motivoFora(linha(), { ...transacao, VERIF_SEPAR_PROD: 'S' })).toMatch(/não conferido/));
	test('já recebido', () => expect(s.motivoFora(linha({ QTDE_MOV: 10 }), transacao)).toMatch(/Já recebido/));
	test('bloqueado para recálculo', () => expect(s.motivoFora(linha(), transacao, { bloqueados: new Set([5]) })).toMatch(/bloqueado/));
	test('tipo não aceito', () => expect(s.motivoFora(linha(), { ...transacao, TIPOS_PROD: 'NSS' })).toMatch(/tipo de produto/));
});

test('transação que trabalha com pedido e a que exige', () => {
	expect(s.aceitaPedido(transacao)).toBe(true);
	expect(s.aceitaPedido({ ...transacao, INTEGRACAO: 'S' })).toBe(false);
	expect(s.exigePedido({ ...transacao, INTEGRACAO: 'O' })).toBe(true);
	expect(s.exigePedido({ ...transacao, INTEGRACAO: 'O', TIPO: 'T' })).toBe(false);
});

test('vínculo incompleto é recusado', () => {
	expect(s.lerVinculo({ codigo: '10', item: '2' }, 'Item 1')).toEqual({ pedido: { codigo: 10, item: 2 } });
	expect(s.lerVinculo({ codigo: 10 }, 'Item 1').erro).toMatch(/Item 1/);
	expect(s.lerVinculo(undefined, 'Item 1')).toEqual({ pedido: null });
});
