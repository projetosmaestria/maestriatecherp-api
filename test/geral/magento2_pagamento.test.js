/*
 * Magento 2 — pagamento do pedido da loja → tipo de recebimento e parcelas (services/integracao/magento2/pagamento.js,
 * item 7 de docs/integracao_magento2/decisoes.md). Função pura, sem banco; os pedidos vêm do simulador do demo.
 * Rodar: npx jest test/geral/magento2_pagamento.test.js
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));

const pagamento = require('../../services/integracao/magento2/pagamento');
const { montarPedido } = require('../../demo/magento2_simulado');

// Tipos: 10 cartão (sem dias de compensação), 11 PIX, 12 boleto (3 dias), 13 padrão; forma 20: entrada 0, a cada 30
const REGRAS = {
    depara: {
        pagarme_creditcard: { tipo_recebimento_id: 10 },
        mercadopago_custom: { tipo_recebimento_id: 10, forma_pagamento_id: 20 },
        pagarme_pix: { tipo_recebimento_id: 11 },
        pagarme_billet: { tipo_recebimento_id: 12 },
    },
    tipoPadrao: 13,
    tipos: { 10: { cartao: true, dias_compensacao: 0 }, 11: { cartao: false, dias_compensacao: 0 }, 12: { cartao: false, dias_compensacao: 3 }, 13: { cartao: false, dias_compensacao: 0 } },
    formas: { 20: { dias_entrada: 0, intervalo: 30 } },
};
const HOJE = '2026-11-19';
const pedido = (extra) => ({
    created_at: '2026-11-10 14:00:00', state: 'processing', subtotal: 300, discount_amount: 0, shipping_amount: 0, tax_amount: 0, grand_total: 300, total_paid: 300,
    payment: { method: 'pagarme_pix', additional_information: [] }, ...extra,
});
const soma = (ps) => Math.round(ps.reduce((s, p) => s + p.valor, 0) * 100) / 100;

describe('Pagamento do pedido do Magento', () => {
    test('cartão parcelado com juros da loja: 3 parcelas a cada 30 dias e os juros como acréscimo', () => {
        const p = montarPedido(0, Date.parse('2026-11-01T12:00:00Z')); // pagarme_creditcard, 3x, juros 3,99%
        const r = pagamento.calcular(p, REGRAS, { hoje: HOJE });
        expect(r).toMatchObject({ metodo: 'pagarme_creditcard', tipo_recebimento_id: 10, sem_depara: false, pago: true, quantidade: 3, regra_prazo: 'cartao', pendencias: [] });
        const base = Math.round((p.subtotal - Math.abs(p.discount_amount) + p.shipping_amount) * 100) / 100;
        expect(r.acrescimo).toBeCloseTo(p.grand_total - base, 2);
        expect(r.acrescimo).toBeGreaterThan(0);
        expect(soma(r.parcelas)).toBe(p.grand_total);
        const dia = p.created_at.slice(0, 10);
        const mais = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
        expect(r.parcelas.map((x) => x.vencimento)).toEqual([mais(dia, 30), mais(dia, 60), mais(dia, 90)]);
    });

    test('valores iguais e o resto do arredondamento na última parcela', () => {
        const r = pagamento.calcular(pedido({ grand_total: 100, subtotal: 100, total_paid: 100, payment: { method: 'pagarme_creditcard', additional_information: ['{"installments":"3"}'] } }), REGRAS, { hoje: HOJE });
        expect(r.parcelas.map((x) => x.valor)).toEqual([33.33, 33.33, 33.34]);
    });

    test('Mercado Pago 6x com forma de pagamento no de-para: 1ª na data do pedido e as demais a cada 30 dias', () => {
        const p = montarPedido(3, Date.parse('2026-11-01T12:00:00Z')); // mercadopago_custom, "installments: 6" + extension_attributes
        const r = pagamento.calcular(p, REGRAS, { hoje: HOJE });
        expect(r).toMatchObject({ tipo_recebimento_id: 10, forma_pagamento_id: 20, quantidade: 6, regra_prazo: 'forma' });
        expect(r.parcelas[0].vencimento).toBe(p.created_at.slice(0, 10));
        expect(r.parcelas).toHaveLength(6);
        expect(soma(r.parcelas)).toBe(p.grand_total);
    });

    test('PIX pago: uma parcela à vista na data do pedido', () => {
        const r = pagamento.calcular(pedido({ payment: { method: 'pagarme_pix', additional_information: ['PIX'] } }), REGRAS, { hoje: HOJE });
        expect(r).toMatchObject({ tipo_recebimento_id: 11, pago: true, quantidade: 1, regra_prazo: 'a_vista', acrescimo: 0 });
        expect(r.parcelas).toEqual([{ parcela: 1, valor: 300, vencimento: '2026-11-10' }]);
    });

    test('boleto pendente de pagamento: não pago, vence pelos dias de compensação do tipo', () => {
        const r = pagamento.calcular(pedido({ state: 'new', status: 'pending', total_paid: 0, payment: { method: 'pagarme_billet', additional_information: ['Boleto bancário'] } }), REGRAS, { hoje: HOJE });
        expect(r).toMatchObject({ tipo_recebimento_id: 12, pago: false, regra_prazo: 'a_receber' });
        expect(r.parcelas).toEqual([{ parcela: 1, valor: 300, vencimento: '2026-11-13' }]);
    });

    test('método desconhecido: tipo padrão e a pendência "Método de pagamento sem de-para"', () => {
        const p = montarPedido(4, Date.parse('2026-11-01T12:00:00Z')); // loja_credito_cliente
        const r = pagamento.calcular(p, REGRAS, { hoje: HOJE });
        expect(r).toMatchObject({ metodo: 'loja_credito_cliente', tipo_recebimento_id: 13, sem_depara: true, pendencias: [pagamento.PENDENCIA_SEM_DEPARA] });
        expect(soma(r.parcelas)).toBe(p.grand_total);
    });

    test('sem de-para e sem tipo padrão: o pedido não se perde, mas fica com as duas pendências', () => {
        const r = pagamento.calcular(pedido({ payment: { method: 'outro' } }), { ...REGRAS, tipoPadrao: null }, { hoje: HOJE });
        expect(r.tipo_recebimento_id).toBeNull();
        expect(r.pendencias).toEqual([pagamento.PENDENCIA_SEM_DEPARA, pagamento.PENDENCIA_SEM_TIPO]);
        expect(r.parcelas).toHaveLength(1);
    });

    test('desconto da loja vai como desconto; diferença a menor também', () => {
        const r = pagamento.calcular(pedido({ subtotal: 200, discount_amount: -20, shipping_amount: 15, grand_total: 195 }), REGRAS, { hoje: HOJE });
        expect(r).toMatchObject({ desconto: 20, frete: 15, acrescimo: 0, total: 195 });
        const menor = pagamento.calcular(pedido({ subtotal: 200, discount_amount: -20, shipping_amount: 15, grand_total: 190 }), REGRAS, { hoje: HOJE });
        expect(menor).toMatchObject({ desconto: 25, acrescimo: 0 });
    });

    test('número de parcelas: objeto, JSON, texto, "6x", extension_attributes, sem informação e limite', () => {
        expect(pagamento.numeroParcelas({ additional_information: { installments: '4' } })).toBe(4);
        expect(pagamento.numeroParcelas({ additional_information: ['{"cc_installments":2}'] })).toBe(2);
        expect(pagamento.numeroParcelas({ additional_information: ['Parcelas: 5'] })).toBe(5);
        expect(pagamento.numeroParcelas({ additional_information: ['Visa 6x sem juros'] })).toBe(6);
        expect(pagamento.numeroParcelas({ extension_attributes: { installments: 10 } })).toBe(10);
        expect(pagamento.numeroParcelas({ additional_information: [] })).toBe(1);
        expect(pagamento.numeroParcelas(null)).toBe(1);
        expect(pagamento.numeroParcelas({ installments: 99 })).toBe(pagamento.MAX_PARCELAS);
    });

    test('cartão sem informação de parcelas: uma parcela no prazo do cartão (dias de compensação do tipo)', () => {
        const regras = { ...REGRAS, tipos: { ...REGRAS.tipos, 10: { cartao: true, dias_compensacao: 2 } } };
        const r = pagamento.calcular(pedido({ payment: { method: 'pagarme_creditcard', additional_information: [] } }), regras, { hoje: HOJE });
        expect(r.parcelas).toEqual([{ parcela: 1, valor: 300, vencimento: '2026-11-12' }]);
    });

    test('pedido sem data usa o dia informado', () => {
        const r = pagamento.calcular(pedido({ created_at: null }), REGRAS, { hoje: HOJE });
        expect(r.parcelas[0].vencimento).toBe(HOJE);
    });
});
