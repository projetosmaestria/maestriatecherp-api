/*
 * Comissão marketplace de um pedido (recalculo.recalcularPedido), usada pelas integrações ao importar, aprovar e cancelar
 * o pedido: calcula pelas regras, troca só os lançamentos da regra e não mexe no pedido já conciliado.
 */
const executados = [];
const ESTADO = { atuais: [], situacao: 'AI', regra: {} };
jest.mock('../../services/financeiro/baixa/banco', () => ({
    PRI: () => 'pri', PUB: () => 'pub', FIN: () => 'fin',
    emTransacao: (_, fn) => fn({}),
    executar: async (sql, params) => { executados.push({ sql, params }); },
    inserir: async (sql, params) => { executados.push({ sql, params }); return 900 + executados.length; },
    consultar: async (sql) => {
        if (/FROM pri\.cad_orca co WHERE co\.CODIGO = :codigo/.test(sql)) {
            return [{ codigo: 55, id_interna: 'P4M-1', filial: 1, vendedor: 7, data: '2026-12-19', forma_pagamento: 0, valor_frete: 20, situacao: ESTADO.situacao, precode: 'N', anymarket: 'N', plug4market_id: 'P4M-1' }];
        }
        if (/FROM pri\.regra_comis_marketplace r WHERE/.test(sql)) {
            return [{ ID: 3, TIPO_REGRA: 'PRODUTO', inicio_iso: '2026-01-01', fim_iso: '2026-12-31', APLIC_EMPRESA: 'G', APLIC_REGIAO: 'G', APLIC_FORMAPGTO: 'G', APLIC_VENDEDOR: 'G', APLIC_PRODUTO: 'G', PERC_COMISSAO: 10, CONSIDERAR_CANCELAMENTO: 'N', ...ESTADO.regra }];
        }
        if (/FROM pri\.pro_orca po/.test(sql)) return [{ pedido: 55, codigo: 1, sequencia: 1, produto: 4, total_liquido: 150, desconto: 0, grupo: 1, subgrupo: 1, marca: 1, class_fiscal: 1 }];
        if (/FROM pri\.comissao_marketplace WHERE PEDIDO_ID IN/.test(sql)) return ESTADO.atuais;
        return [];
    },
}));
jest.mock('../../services/vendas/gestao_comissao_marketplace/consulta', () => ({
    estrutura: async () => ({ pedido: new Set(['PRECODE', 'ANYMARKET', 'PLUG4MARKET_ID', 'ID_INTERNA', 'VALOR_FRETE', 'FORMA_PAGAMENTO']), fornecedores: false }),
}));
const recalculo = require('../../services/vendas/gestao_comissao_marketplace/recalculo');

beforeEach(() => { executados.length = 0; ESTADO.atuais = []; ESTADO.situacao = 'AI'; ESTADO.regra = {}; });

test('pedido sem comissão: grava o lançamento da regra (10% de 150,00) com a API do MaestriaTech Marketplace', async () => {
    const r = await recalculo.recalcularPedido(55);
    expect(r).toMatchObject({ resultado: 'calculada', antes: 0, total: 15, lancamentos: 1 });
    const ins = executados.find((e) => /INSERT INTO pri\.comissao_marketplace/.test(e.sql));
    expect(ins.params).toMatchObject({ pedido: 55, tipo: 'PRODUTO', api: 'PLUG4MARKET', vendedor: 7, base: 150, comissao: 15 });
    expect(executados.some((e) => /INSERT INTO pri\.item_comissao_produto_marketplace/.test(e.sql))).toBe(true);
    expect(executados.some((e) => /DELETE/.test(e.sql))).toBe(false);
});

test('processado de novo: com a mesma comissão nada muda; com outra, troca só os lançamentos da regra', async () => {
    ESTADO.atuais = [{ id: 70, pedido: 55, tipo: 'PRODUTO', tl: 0, base: 150, comissao: 15, conc: 0, ident: 'N' }, { id: 71, pedido: 55, tipo: 'TARIFA', tl: 4, base: 0, comissao: 3, conc: 0, ident: 'N' }];
    expect((await recalculo.recalcularPedido(55)).resultado).toBe('igual');
    expect(executados).toHaveLength(0);
    ESTADO.regra = { PERC_COMISSAO: 12 };
    const r = await recalculo.recalcularPedido(55);
    expect(r).toMatchObject({ resultado: 'calculada', antes: 15, total: 18 });
    const apagou = executados.find((e) => /DELETE FROM pri\.comissao_marketplace WHERE ID IN/.test(e.sql));
    expect(apagou.params.ids).toEqual([70]);
    expect(apagou.sql).toMatch(/TIPO_LANCAMENTO_ID, 0\) = 0/);
});

test('comissão da regra já conciliada: o pedido não é recalculado', async () => {
    ESTADO.atuais = [{ id: 70, pedido: 55, tipo: 'PRODUTO', tl: 0, base: 150, comissao: 15, conc: 8, ident: 'S' }];
    ESTADO.regra = { PERC_COMISSAO: 12 };
    expect(await recalculo.recalcularPedido(55)).toMatchObject({ resultado: 'conciliada', total: 15 });
    expect(executados).toHaveLength(0);
});

test('pedido cancelado: a regra sem "considerar cancelamento" deixa de valer e a comissão dela sai; com a opção, continua', async () => {
    ESTADO.situacao = 'CA';
    ESTADO.atuais = [{ id: 70, pedido: 55, tipo: 'PRODUTO', tl: 0, base: 150, comissao: 15, conc: 0, ident: 'N' }];
    expect(await recalculo.recalcularPedido(55)).toMatchObject({ resultado: 'calculada', antes: 15, total: 0, lancamentos: 0 });
    expect(executados.find((e) => /DELETE FROM pri\.comissao_marketplace/.test(e.sql)).params.ids).toEqual([70]);
    expect(executados.some((e) => /INSERT/.test(e.sql))).toBe(false);
    executados.length = 0;
    ESTADO.regra = { CONSIDERAR_CANCELAMENTO: 'S' };
    expect((await recalculo.recalcularPedido(55)).resultado).toBe('igual');
});
