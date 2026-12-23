/*
 * Ajustes da adquirente lançados como despesa na conciliação de cartões (Conciliadora), sem banco:
 *   - serviço (services/financeiro/conciliadora/ajustes.js): título a pagar baixado e conciliado pelo serviço único
 *     (gerarPagamentoBaixado) com a configuração da taxa da conta, lote só com o CONTEUDO_JSON (sem itens), conta sem
 *     taxa (422), ajuste já lançado (409), lote estornado pelo desktop com o título ainda existente e estorno pelo
 *     serviço único (excluirPagamentoGerado);
 *   - estorno do lote (conciliadora/baixa.js) que delega aos ajustes sem tocar em cartao_mvtos/comissão;
 *   - controller: grupo "baixados" para o ajuste lançado, tudo ou nada (422), 403 sem a 433.87 e a conta padrão.
 * Rodar: npx jest test/financeiro/conciliadora_ajustes
 */
jest.mock('../../controllers/geral/log_alteracao', () => ({ historicoAgrupado: jest.fn() }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', chave: () => 'x', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));
jest.mock('../../services/financeiro/baixa', () => {
    class ErroBaixa extends Error {
        constructor(status, message, detalhes) { super(message); this.status = status; this.detalhes = detalhes; }
    }
    let proximo = 500;
    return {
        ErroBaixa,
        gerarPagamentoBaixado: jest.fn(async (t, logs) => { logs.push(['1', 'PAGAMENTO']); return proximo++; }),
        excluirPagamentoGerado: jest.fn(async () => {}),
        conta: { lancar: jest.fn(), excluir: jest.fn() },
        banco: { comTravaCodBaixa: jest.fn(async (fn) => fn()) },
    };
});
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: () => true }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/financeiro/conciliadora/cliente_http', () => ({
    ErroConciliadora: class extends Error {},
    configuracao: jest.fn(async () => ({ ativo: true, token: 't', refoId: '1', margem: 0 })),
    todosPagamentos: jest.fn(async () => []),
}));

const db = require('../../databases/sq_financeiro');
const dbPrincipal = require('../../databases/sq_principal');
const servicoBaixa = require('../../services/financeiro/baixa');
const ajustes = require('../../services/financeiro/conciliadora/ajustes');
const baixaConciliadora = require('../../services/financeiro/conciliadora/baixa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const conciliadora = require('../../services/financeiro/conciliadora/cliente_http');

const t = { commit: jest.fn(async () => {}), rollback: jest.fn(async () => {}) };

/** Banco falso: responde pela 1ª regra cujo padrão casa com o SQL; guarda as gravações. */
let regras = [];
let gravacoes = [];
function banco(lista) {
    regras = lista;
    gravacoes = [];
    db.query.mockReset();
    db.query.mockImplementation(async (sql, { replacements = {}, type } = {}) => {
        const r = regras.find(([padrao]) => padrao.test(sql));
        if (!type) gravacoes.push({ sql, repl: replacements });
        if (r) return typeof r[1] === 'function' ? r[1](replacements, sql) : r[1];
        return type ? [] : [0, 0];
    });
    db.transaction.mockReset();
    db.transaction.mockResolvedValue(t);
    t.commit.mockClear();
    t.rollback.mockClear();
}

const CONTA_OK = {
    id: 3, nome: 'CARTÕES SICREDI', integrando: 2, fornecedor_id: 40, fornecedor: 'Sicredi', plano_id: 7, plano: 'Taxas de cartão',
    centro_id: 2, centro: 'Administrativo', tipo_pagamento_id: 5, tipo_pagamento: 'Débito em conta',
};
const linhaConta = (extra = {}) => ({ ...CONTA_OK, ...extra });
const ajuste = (extra = {}) => ({
    id: '970000101', resumo_venda: '970000101', tipo_transacao: 'Cancelamento', observacao: 'Ajuste Taxas e encargos',
    data_pagamento: '2026-11-15', valor_bruto: -89.9, ajuste: true, grupo: 'ajustes', ...extra,
});
const jsonLote = (itens, conta = 3) => ajustes.jsonAscii({ tipo: 'ajustes_adquirente', conta, itens });

beforeEach(() => {
    servicoBaixa.gerarPagamentoBaixado.mockClear();
    servicoBaixa.excluirPagamentoGerado.mockClear();
});

describe('serviço dos ajustes', () => {
    test('lança cada ajuste como título baixado pelo serviço único, com a configuração da taxa da conta', async () => {
        banco([
            [/FROM x_financeiro\.ct_mvto m/, [linhaConta()]],
            [/CONTEUDO_JSON LIKE/, []],
            [/INSERT INTO x_principal\.conciliacao_conciliadora/, [77, 1]],
        ]);
        const r = await ajustes.lancar({ empresa: 1, inicio: '2026-11-01', fim: '2026-11-18', conta: 3, itens: [ajuste(), ajuste({ id: '970000105', resumo_venda: '970000105', valor_bruto: -10 })] });
        expect(servicoBaixa.gerarPagamentoBaixado).toHaveBeenCalledTimes(2);
        const dados = servicoBaixa.gerarPagamentoBaixado.mock.calls[0][2];
        expect(dados).toMatchObject({
            data: '2026-11-15', valor: 89.9, conta: 3, filial: 1, fornecedor: 40, plano: 7, centro: 2, tipoPagamento: 5, documento: 'AJ 970000101',
        });
        expect(dados.historico).toBe('Ajuste da adquirente - Cancelamento - Ajuste Taxas e encargos - resumo de venda 970000101 - XKEY CONCILIAÇÃO');
        expect(r).toMatchObject({ conciliacao_id: 77, total: 99.9 });
        expect(r.itens.map((i) => i.ct_pagar)).toHaveLength(2);
        // Lote sem itens: nada em item_conciliacao_conciliadora; o JSON leva os títulos e é só ASCII
        expect(gravacoes.some((g) => /item_conciliacao_conciliadora/.test(g.sql))).toBe(false);
        const lote = gravacoes.find((g) => /INSERT INTO x_principal\.conciliacao_conciliadora/.test(g.sql));
        expect(lote.repl.json.startsWith(ajustes.PREFIXO_JSON)).toBe(true);
        expect(/^[\x20-\x7e]*$/.test(lote.repl.json)).toBe(true);
        const o = ajustes.lerLote(lote.repl.json);
        expect(o.itens.map((i) => [i.id, i.valor_despesa])).toEqual([['970000101', 89.9], ['970000105', 10]]);
        expect(o.itens[0].ct_pagar).toBe(r.itens[0].ct_pagar);
        expect(t.commit).toHaveBeenCalled();
        expect(r.logs.some(([, h]) => /DESPESA DE AJUSTE DA ADQUIRENTE/.test(h))).toBe(true);
    });

    test('conta sem a configuração da taxa: 422 com o código da conta, nada gravado', async () => {
        banco([[/FROM x_financeiro\.ct_mvto m/, [linhaConta({ plano_id: 0, tipo_pagamento_id: 0 })]]]);
        await expect(ajustes.lancar({ empresa: 1, inicio: '2026-11-01', fim: '2026-11-18', conta: 3, itens: [ajuste()] }))
            .rejects.toMatchObject({ status: 422, detalhes: { conta: 3, configurar: true }, message: expect.stringContaining('o plano financeiro, o tipo de pagamento') });
        expect(servicoBaixa.gerarPagamentoBaixado).not.toHaveBeenCalled();
    });

    test('conta que não é de cartão da empresa: 422', async () => {
        banco([[/FROM x_financeiro\.ct_mvto m/, [linhaConta()]]]);
        await expect(ajustes.lancar({ empresa: 1, inicio: '2026-11-01', fim: '2026-11-18', conta: 99, itens: [ajuste()] })).rejects.toMatchObject({ status: 422 });
    });

    test('ajuste já lançado em outro lote: 409 e desfaz a transação', async () => {
        banco([
            [/FROM x_financeiro\.ct_mvto m/, [linhaConta()]],
            [/CONTEUDO_JSON LIKE/, [{ id: 70, status: 'PROCESSADO', json: jsonLote([{ ...ajuste(), id: '970000101.00', ct_pagar: 400, valor_despesa: 89.9 }]) }]],
            [/FROM x_financeiro\.ct_pagar WHERE CODIGO IN/, [{ codigo: 400, documento: 'AJ 970000101' }]],
            [/FROM x_financeiro\.ct_mvto WHERE CODIGO IN/, [{ id: 3, nome: 'CARTÕES' }]],
        ]);
        await expect(ajustes.lancar({ empresa: 1, inicio: '2026-11-01', fim: '2026-11-18', conta: 3, itens: [ajuste()] }))
            .rejects.toMatchObject({ status: 409, message: expect.stringContaining('lote 70') });
        expect(t.rollback).toHaveBeenCalled();
        expect(servicoBaixa.gerarPagamentoBaixado).not.toHaveBeenCalled();
    });

    test('lançados: lote processado vale; lote estornado só enquanto o título existir (estorno do desktop)', async () => {
        banco([
            [/CONTEUDO_JSON LIKE/, [
                { id: 70, status: 'ESTORNADO', json: jsonLote([{ ...ajuste(), ct_pagar: 400, valor_despesa: 89.9 }]) },
                { id: 71, status: 'ESTORNADO', json: jsonLote([{ ...ajuste({ id: 'B' }), ct_pagar: 401, valor_despesa: 5 }]) },
                { id: 72, status: 'PROCESSADO', json: jsonLote([{ ...ajuste({ id: 'C' }), ct_pagar: 402, valor_despesa: 6 }]) },
                { id: 73, status: 'PROCESSADO', json: '[{"Id":"outro lote"}]' },
            ]],
            [/FROM x_financeiro\.ct_pagar WHERE CODIGO IN/, [{ codigo: 400, documento: 'AJ 970000101' }, { codigo: 402, documento: 'AJ C' }]],
            [/FROM x_financeiro\.ct_mvto WHERE CODIGO IN/, [{ id: 3, nome: 'CARTÕES' }]],
        ]);
        const m = await ajustes.lancados(1, ['970000101', 'B', 'C', 'D']);
        expect(m.get('970000101')).toMatchObject({ lote: 70, lote_estornado: true, ct_pagar: 400, titulo_existe: true, conta: 'CARTÕES' });
        expect(m.has('b')).toBe(false);
        expect(m.get('c')).toMatchObject({ lote: 72, lote_estornado: false, ct_pagar: 402 });
        expect(m.has('d')).toBe(false);
    });

    test('estorno dos itens: só os títulos que ainda existem, pelo serviço único', async () => {
        banco([[/FROM x_financeiro\.ct_pagar WHERE CODIGO = :ct FOR UPDATE/, (r) => (r.ct === 500 ? [{ codigo: 500 }] : [])]]);
        const logs = [];
        const feitos = await ajustes.estornarItens(t, jsonLote([{ ...ajuste(), ct_pagar: 500, valor_despesa: 89.9 }, { ...ajuste({ id: 'B' }), ct_pagar: 501, valor_despesa: 1 }]), logs);
        expect(feitos).toEqual([500]);
        expect(servicoBaixa.excluirPagamentoGerado).toHaveBeenCalledWith(t, 500);
        expect(servicoBaixa.excluirPagamentoGerado).toHaveBeenCalledTimes(1);
        expect(logs[0][1]).toMatch(/EXCLUSÃO DA DESPESA DE AJUSTE/);
    });

    test('documento no tamanho da coluna e o Id quando não há resumo de venda', () => {
        expect(ajustes.documentoDe({ id: '1', resumo_venda: '9'.repeat(40) })).toHaveLength(30);
        expect(ajustes.documentoDe({ id: '9271535947', resumo_venda: '' })).toBe('AJ 9271535947');
    });
});

describe('estorno do lote (conciliadora/baixa.js)', () => {
    test('lote de ajustes: desfaz as despesas e marca ESTORNADO, sem mexer em cartão nem comissão', async () => {
        const json = jsonLote([{ ...ajuste(), ct_pagar: 500, valor_despesa: 89.9 }]);
        banco([
            [/FROM x_principal\.conciliacao_conciliadora WHERE ID = :lote FOR UPDATE/, [{ id: 80, status: 'PROCESSADO', json_ajustes: json }]],
            [/FROM x_financeiro\.ct_pagar WHERE CODIGO = :ct FOR UPDATE/, [{ codigo: 500 }]],
        ]);
        const r = await baixaConciliadora.estornar(80);
        expect(r).toMatchObject({ ajustes: true, itens: [500] });
        expect(servicoBaixa.excluirPagamentoGerado).toHaveBeenCalledWith(t, 500);
        expect(gravacoes.some((g) => /SET STATUS = 'ESTORNADO'/.test(g.sql))).toBe(true);
        expect(gravacoes.some((g) => /cartao_mvtos|comis_pgto/.test(g.sql))).toBe(false);
        expect(t.commit).toHaveBeenCalled();
    });

    test('lista de lotes: o de ajustes traz tipo, quantidade e valor das despesas', async () => {
        banco([
            [/COUNT\(i\.ID\) AS itens/, [
                { id: 81, status: 'PROCESSADO', itens: 0, valor_bruto: 0, de_ajustes: 1 },
                { id: 79, status: 'PROCESSADO', itens: 2, valor_bruto: 300, de_ajustes: 0 },
            ]],
            [/WHERE ID IN \(:ids\)/, [{ id: 81, json: jsonLote([{ ...ajuste(), ct_pagar: 1, valor_despesa: 89.9 }, { ...ajuste({ id: 'B' }), ct_pagar: 2, valor_despesa: 10 }]) }]],
        ]);
        const lista = await baixaConciliadora.lotes(1);
        expect(lista[0]).toMatchObject({ id: 81, tipo: 'ajustes', itens: 2, valor_despesas: 99.9 });
        expect(lista[1]).toMatchObject({ id: 79, tipo: 'pagamentos', itens: 2 });
        expect(lista[0]).not.toHaveProperty('de_ajustes');
    });
});

describe('controller', () => {
    const controller = require('../../controllers/financeiro/conciliacao_cartao');
    const localizacao = require('../../services/financeiro/conciliadora/localizacao');
    const resposta = () => {
        const res = { statusCode: 200, corpo: null };
        res.status = (c) => { res.statusCode = c; return res; };
        res.json = (j) => { res.corpo = j; return res; };
        return res;
    };
    const pedir = async (fn, req) => { const res = resposta(); await fn({ userId: 1, supervisor: 'S', query: {}, body: {}, params: {}, ...req }, res); return res; };
    const PERIODO = { empresa: 1, data_inicial: '2026-11-01', data_final: '2026-11-18' };
    let spyLocalizar;
    let spyLancados;

    beforeEach(() => {
        dbPrincipal.query.mockReset();
        dbPrincipal.query.mockImplementation(async (sql) => {
            if (/FROM x_principal\.empresas/.test(sql)) return [{ codigo: 1, nome_fantasia: 'Demo', conciliadora: 1, cartoes: 1 }];
            if (/information_schema/.test(sql)) return [{ n: 1 }];
            if (/FROM x_financeiro\.ct_mvto WHERE CODIGO IN/.test(sql)) return [{ id: 3, fornecedor: 40, plano: 7, tipo_pagamento: 5, plano_antecipacao: 8 }];
            return [];
        });
        helper.verificarPermissao.mockResolvedValue(true);
        auditoria.registrar.mockClear();
        conciliadora.todosPagamentos.mockResolvedValue([{ Id: 'P1' }, { Id: '970000101' }, { Id: '970000105' }]);
        spyLocalizar = jest.spyOn(localizacao, 'localizar').mockImplementation(async () => [
            { id: 'P1', situacao: 'LOCALIZADO', ja_baixado: false, valor_bruto: 100, data_pagamento: '2026-11-15', lancamento: { id: 9, conta_id: 3, plano_financeiro_id: 1 } },
            { ...ajuste(), situacao: 'NAO_LOCALIZADO', ja_baixado: false, grupo: undefined },
            { ...ajuste({ id: '970000105', resumo_venda: '970000105' }), situacao: 'NAO_LOCALIZADO', ja_baixado: false, grupo: undefined },
        ]);
        spyLancados = jest.spyOn(ajustes, 'lancados').mockResolvedValue(new Map([['970000105', { lote: 70, ct_pagar: 400, lote_estornado: false }]]));
    });
    afterEach(() => { spyLocalizar.mockRestore(); spyLancados.mockRestore(); });

    test('prévia: ajuste lançado vai para "baixados" com a despesa; o outro fica em "ajustes"', async () => {
        const res = await pedir(controller.previa, { query: { ...PERIODO, atualizar: '1' } });
        const [p1, a1, a2] = res.corpo.itens;
        expect(p1.grupo).toBe('prontos');
        expect(a1).toMatchObject({ grupo: 'ajustes', motivo: 'ajuste_adquirente' });
        expect(a2).toMatchObject({ grupo: 'baixados', motivo: 'ajuste_lancado', ja_baixado: true, conciliacao_id: 70, despesa: { ct_pagar: 400 } });
        expect(res.corpo.resumo.ajustes.quantidade).toBe(1);
        expect(spyLancados).toHaveBeenCalledWith(1, ['970000101', '970000105']);
    });

    test('lançar: tudo ou nada (pagamento pronto ou ajuste já lançado na seleção = 422, nada gravado)', async () => {
        await pedir(controller.previa, { query: { ...PERIODO, atualizar: '1' } });
        const spy = jest.spyOn(ajustes, 'lancar');
        const res = await pedir(controller.lancarAjustes, { body: { ...PERIODO, conta: 3, ids: ['970000101', 'P1', '970000105'] } });
        expect(res.statusCode).toBe(422);
        expect(res.corpo.problemas).toHaveLength(2);
        expect(res.corpo.problemas.join(' ')).toMatch(/não é um ajuste/);
        expect(res.corpo.problemas.join(' ')).toMatch(/já lançado como despesa no lote 70/);
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
    });

    test('lançar: grava pelo serviço, registra a auditoria e responde o lote', async () => {
        await pedir(controller.previa, { query: { ...PERIODO, atualizar: '1' } });
        const spy = jest.spyOn(ajustes, 'lancar').mockResolvedValue({
            conciliacao_id: 90, logs: [['1', 'x']], conta: CONTA_OK, total: 89.9, itens: [{ id: '970000101', ct_pagar: 500, valor: 89.9, documento: 'AJ 970000101' }],
        });
        const res = await pedir(controller.lancarAjustes, { body: { ...PERIODO, conta: 3, ids: ['970000101'] } });
        expect(res.statusCode).toBe(200);
        expect(res.corpo).toMatchObject({ conciliacao_id: 90, quantidade: 1 });
        expect(spy.mock.calls[0][0]).toMatchObject({ empresa: 1, conta: 3, inicio: '2026-11-01', fim: '2026-11-18' });
        expect(spy.mock.calls[0][0].itens.map((i) => i.id)).toEqual(['970000101']);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'conciliacao_conciliadora', registroId: 90, acao: 'I' }));
        expect(auditoria.logDesktop).toHaveBeenCalled();
        spy.mockRestore();
    });

    test('lançar sem a 433.87: 403 com o caminho da permissão', async () => {
        helper.verificarPermissao.mockResolvedValue(false);
        const res = await pedir(controller.lancarAjustes, { body: { ...PERIODO, conta: 3, ids: ['970000101'] } });
        expect(res.statusCode).toBe(403);
        expect(res.corpo.message).toMatch(/433\.87/);
    });

    test('contas: padrão é a conta mais usada pelos lançamentos localizados da prévia', async () => {
        await pedir(controller.previa, { query: { ...PERIODO, atualizar: '1' } });
        const spy = jest.spyOn(ajustes, 'contas').mockResolvedValue([
            { ...CONTA_OK, id: 2, taxa_configurada: true, integrando: 1 }, { ...CONTA_OK, id: 3, taxa_configurada: false },
        ]);
        const res = await pedir(controller.contasAjustes, { query: PERIODO });
        expect(res.corpo.padrao).toBe(3);
        const semPrevia = await pedir(controller.contasAjustes, { query: { empresa: 1 } });
        expect(semPrevia.corpo.padrao).toBe(2);
        spy.mockRestore();
    });
});
