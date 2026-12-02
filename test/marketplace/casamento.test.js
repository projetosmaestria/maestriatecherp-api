const { casar, distribuir } = require('../../services/marketplace/mercado_livre/casamento');

const titulo = (id, parcela, valor, extra = {}) => ({ id, parcela, vencimento: `2026-10-${String(parcela).padStart(2, '0')}`, valor, saldo: valor, baixado: false, ...extra });
const pedido = (id, numero, filial, titulos) => ({ id, numero, filial, titulos });
const venda = (id, extra) => ({ id, tipo: 'venda', pedidoExterno: '', carrinhoExterno: '', referenciaExterna: '', valorBruto: 0, ...extra });

describe('casamento das liberações com as vendas do SAX', () => {
    test('pedido com uma parcela e valor exato: pronto para baixar', () => {
        const r = casar([venda(1, { pedidoExterno: '2000000000000001', valorBruto: 200 })],
            [pedido(10, '2000000000000001', 1, [titulo(100, 1, 200)])], { empresaId: 1 });
        expect(r.grupos).toHaveLength(1);
        expect(r.grupos[0]).toMatchObject({ situacao: 'CASADO', por: 'pedido', pedidoId: 10, valor: 200, valorAberto: 200, diferenca: 0 });
        expect(r.grupos[0].baixas).toEqual([{ tituloId: 100, parcela: 1, saldo: 200, valor: 200, desconto: 0, acrescimo: 0, parcial: false }]);
    });

    test('carrinho: pedidos do mesmo PACK_ID somam no pedido do SAX gravado pelo carrinho', () => {
        const r = casar([
            venda(1, { pedidoExterno: '2000000000000002', carrinhoExterno: '3000000000000009', valorBruto: 100 }),
            venda(2, { pedidoExterno: '2000000000000003', carrinhoExterno: '3000000000000009', valorBruto: 50 }),
        ], [pedido(11, '3000000000000009', 1, [titulo(101, 1, 150)])], { empresaId: 1 });
        expect(r.grupos).toHaveLength(1);
        expect(r.grupos[0]).toMatchObject({ situacao: 'CASADO', por: 'carrinho', movimentos: [1, 2], valor: 150 });
    });

    test('Plug4Market: pedido gravado com o orderIdCustom é achado pelo saleChannelOrderId do arquivo (numeros)', () => {
        const p = { ...pedido(13, '2000015847293507', 1, [titulo(103, 1, 80)]), numeros: ['2000019322108128'] };
        const r = casar([venda(1, { pedidoExterno: '2000019322108128', valorBruto: 80 })], [p], { empresaId: 1 });
        expect(r.grupos[0]).toMatchObject({ situacao: 'CASADO', por: 'pedido', pedidoId: 13, numero: '2000019322108128' });
    });

    test('sem pedido e sem carrinho, usa a referência externa (como o desktop)', () => {
        const r = casar([venda(1, { referenciaExterna: 'ABC-1', valorBruto: 10 })], [pedido(12, 'ABC-1', 1, [titulo(102, 1, 10)])], { empresaId: 1 });
        expect(r.grupos[0]).toMatchObject({ situacao: 'CASADO', por: 'referencia' });
    });

    test('parcelas em ordem até o valor liberado (liberação parcela a parcela)', () => {
        const titulos = [titulo(203, 3, 100), titulo(201, 1, 100), titulo(202, 2, 100)];
        const r = casar([venda(1, { pedidoExterno: 'P1', valorBruto: 200 })], [pedido(20, 'P1', 1, titulos)], { empresaId: 1 });
        expect(r.grupos[0].situacao).toBe('CASADO');
        expect(r.grupos[0].baixas.map((b) => [b.tituloId, b.valor])).toEqual([[201, 100], [202, 100]]);
    });

    test('pula parcela já baixada', () => {
        const titulos = [titulo(201, 1, 100, { baixado: true, saldo: 0 }), titulo(202, 2, 100)];
        const r = casar([venda(1, { pedidoExterno: 'P1', valorBruto: 100 })], [pedido(20, 'P1', 1, titulos)], { empresaId: 1 });
        expect(r.grupos[0].baixas.map((b) => b.tituloId)).toEqual([202]);
    });

    test('diferença dentro da tolerância: desconto na última parcela', () => {
        const r = casar([venda(1, { pedidoExterno: 'P1', valorBruto: 99.97 })], [pedido(20, 'P1', 1, [titulo(201, 1, 100)])], { empresaId: 1, tolerancia: 0.05 });
        expect(r.grupos[0]).toMatchObject({ situacao: 'CASADO', diferenca: -0.03 });
        expect(r.grupos[0].baixas[0]).toMatchObject({ valor: 99.97, desconto: 0.03, parcial: false });
    });

    test('valor a mais dentro da tolerância: acréscimo', () => {
        const r = casar([venda(1, { pedidoExterno: 'P1', valorBruto: 100.02 })], [pedido(20, 'P1', 1, [titulo(201, 1, 100)])], { empresaId: 1, tolerancia: 0.05 });
        expect(r.grupos[0]).toMatchObject({ situacao: 'CASADO', diferenca: 0.02 });
        expect(r.grupos[0].baixas[0]).toMatchObject({ valor: 100, acrescimo: 0.02 });
    });

    test('acima da tolerância fica divergente (para decidir na tela)', () => {
        const menor = casar([venda(1, { pedidoExterno: 'P1', valorBruto: 90 })], [pedido(20, 'P1', 1, [titulo(201, 1, 100)])], { empresaId: 1, tolerancia: 0.05 });
        expect(menor.grupos[0]).toMatchObject({ situacao: 'DIVERGENTE', diferenca: -10 });
        expect(menor.grupos[0].baixas[0]).toMatchObject({ valor: 90, parcial: true });
        expect(menor.grupos[0].motivo).toMatch(/faltam R\$ 10,00/);
        const maior = casar([venda(1, { pedidoExterno: 'P1', valorBruto: 130 })], [pedido(20, 'P1', 1, [titulo(201, 1, 100)])], { empresaId: 1 });
        expect(maior.grupos[0]).toMatchObject({ situacao: 'DIVERGENTE', diferenca: 30 });
    });

    test('confere a empresa da conta', () => {
        const r = casar([venda(1, { pedidoExterno: 'P1', valorBruto: 100 })], [pedido(20, 'P1', 2, [titulo(201, 1, 100)])], { empresaId: 1 });
        expect(r.grupos[0]).toMatchObject({ situacao: 'OUTRA_EMPRESA', baixas: [] });
    });

    test('pedido não encontrado, sem número, sem título, já baixado e repetido', () => {
        const pedidos = [
            pedido(30, 'SEMTIT', 1, []),
            pedido(31, 'PAGO', 1, [titulo(301, 1, 50, { baixado: true, saldo: 0 })]),
            pedido(32, 'DUP', 1, [titulo(302, 1, 10)]),
            pedido(33, 'DUP', 1, [titulo(303, 1, 10)]),
        ];
        const r = casar([
            venda(1, { pedidoExterno: 'NAOEXISTE', valorBruto: 10 }),
            venda(2, { valorBruto: 10 }),
            venda(3, { pedidoExterno: 'SEMTIT', valorBruto: 10 }),
            venda(4, { pedidoExterno: 'PAGO', valorBruto: 50 }),
            venda(5, { pedidoExterno: 'DUP', valorBruto: 10 }),
        ], pedidos, { empresaId: 1 });
        const por = Object.fromEntries(r.grupos.map((g) => [g.movimentos[0], g.situacao]));
        expect(por).toEqual({ 1: 'SEM_VENDA', 2: 'SEM_NUMERO', 3: 'SEM_TITULO', 4: 'BAIXADO', 5: 'AMBIGUO' });
    });

    test('só as vendas entram; devolução no mesmo período reduz o valor', () => {
        const r = casar([
            venda(1, { pedidoExterno: 'P1', valorBruto: 100 }),
            { id: 2, tipo: 'devolucao', pedidoExterno: 'P1', valorBruto: -100 },
            { id: 3, tipo: 'saque', valorBruto: 0 },
        ], [pedido(20, 'P1', 1, [titulo(201, 1, 100)])], { empresaId: 1 });
        expect(r.ignorados).toEqual([2, 3]);
        expect(r.grupos[0].situacao).toBe('CASADO');
        const soDevolucao = casar([venda(1, { pedidoExterno: 'P1', valorBruto: -100 })], [pedido(20, 'P1', 1, [titulo(201, 1, 100)])], { empresaId: 1 });
        expect(soDevolucao.grupos[0].situacao).toBe('SEM_VALOR');
    });

    test('número repetido: fica o pedido da empresa que não está cancelado', () => {
        const pedidos = [
            { ...pedido(40, 'REP', 1, [titulo(401, 1, 10)]), situacao: 'CA' },
            { ...pedido(41, 'REP', 4, [titulo(402, 1, 10)]), situacao: 'FI' },
            { ...pedido(42, 'REP', 1, [titulo(403, 1, 10)]), situacao: 'FI' },
        ];
        const r = casar([venda(1, { pedidoExterno: 'REP', valorBruto: 10 })], pedidos, { empresaId: 1 });
        expect(r.grupos[0]).toMatchObject({ situacao: 'CASADO', pedidoId: 42 });
    });

    test('venda do Full sem título tem aviso próprio', () => {
        const r = casar([venda(1, { pedidoExterno: 'F1', valorBruto: 10 })], [{ ...pedido(50, 'F1', 1, []), fulfillment: true }], { empresaId: 1 });
        expect(r.grupos[0].situacao).toBe('FULL_SEM_TITULO');
    });

    test('distribuir sem títulos em aberto', () => {
        expect(distribuir(10, [], 0)).toMatchObject({ situacao: 'DIVERGENTE', diferenca: 10, baixas: [] });
    });
});
