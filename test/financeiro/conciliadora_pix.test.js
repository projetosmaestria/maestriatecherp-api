/*
 * Localização dos PIX da Conciliadora (services/financeiro/conciliadora/localizacao.js), sem banco: data da venda
 * (ou do pagamento) + valor bruto, Terminal só quando informado, preferência pelo cartão PIX e lançamentos já usados
 * por outro pagamento fora da busca.
 * Rodar: npx jest test/financeiro/conciliadora_pix
 */
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));

const db = require('../../databases/sq_financeiro');
const { normalizar, localizar } = require('../../services/financeiro/conciliadora/localizacao');

const lanc = (mov, extra = {}) => ({
    mov, conta_id: 94, conta_nome: 'CARTÕES', filial: 9, cartao_id: 16, cartao_nome: 'VENDA - PIX MAQ', conta_receber_id: mov,
    documento: `D${mov}`, valor_bruto: '230.00', valor_liquido: '230.00', taxa: 0, baixado: 'N', nsu: '025754',
    autorizacao: 'APT20882', parcela: 1, data_lancamento: '2026-09-19', data_credito: '2026-09-19', ...extra,
});
const pix = (extra = {}) => normalizar({
    Id: 9351803857, Modalidade: 'Pix', DataVenda: '2026-09-19T00:00:00', DataPagamento: '2026-09-21T00:00:00',
    ValorBruto: 230, ValorLiquido: 230, Terminal: 'Não Informado', Nsu: '851752497', Autorizacao: 'SE001000000000OMRKB7YD3ATAM4XAL180',
    ...extra,
});

// Responde cada consulta de localizar() pelo trecho do SQL
function banco({ lancamentos = [], usados = [], manuais = [] } = {}) {
    db.query.mockReset();
    db.query.mockImplementation(async (sql, { replacements = {} } = {}) => {
        if (/information_schema/.test(sql)) return [{ n: 1 }];
        if (/cm\.VALOR_BRUTO IN/.test(sql)) {
            return lancamentos.filter((l) => replacements.datas.includes(l.data_lancamento)
                && replacements.lote.includes(Number(l.valor_bruto).toFixed(2)));
        }
        if (/i\.MOVIMENTO_CARTAO_ID IN/.test(sql)) return usados.filter((u) => replacements.lote.includes(u.mov));
        if (/conciliacao_manual_conciliadora WHERE MOVIMENTO_CARTAO_ID IN/.test(sql)) return manuais.filter((u) => replacements.lote.includes(u.mov));
        return [];
    });
}

beforeEach(() => banco());

test('PIX com Terminal "Não Informado": acha pela data da venda e valor, sem olhar a autorização', async () => {
    banco({ lancamentos: [lanc(1074447)] });
    const [r] = await localizar(9, [pix()]);
    expect(r.situacao).toBe('LOCALIZADO');
    expect(r.regra).toBe('pix_venda');
    expect(r.lancamento.id).toBe(1074447);
});

test('sem lançamento na data da venda, tenta a data do pagamento', async () => {
    banco({ lancamentos: [lanc(10, { data_lancamento: '2026-09-21' })] });
    const [r] = await localizar(9, [pix()]);
    expect(r.situacao).toBe('LOCALIZADO');
    expect(r.regra).toBe('pix_pagamento');
});

test('Terminal informado precisa ser igual à autorização do lançamento', async () => {
    banco({ lancamentos: [lanc(1, { autorizacao: 'APT20882' }), lanc(2, { autorizacao: 'APT20883' })] });
    const [r] = await localizar(9, [pix({ Terminal: 'APT20883' })]);
    expect(r.lancamento.id).toBe(2);
    banco({ lancamentos: [lanc(1, { autorizacao: 'APT20882' })] });
    const [s] = await localizar(9, [pix({ Terminal: 'APT20999' })]);
    expect(s.situacao).toBe('NAO_LOCALIZADO');
    expect(s.motivo).toBe('sem_lancamento');
});

test('entre lançamentos de mesmo valor e data, fica o do cartão PIX', async () => {
    banco({ lancamentos: [lanc(1, { cartao_id: 4, cartao_nome: 'VENDA - MAESTRO DEBITO', autorizacao: '015770' }), lanc(2)] });
    const [r] = await localizar(9, [pix()]);
    expect(r.lancamento.id).toBe(2);
});

test('lançamento conciliado ou com vínculo manual para outro pagamento não entra', async () => {
    banco({ lancamentos: [lanc(1), lanc(2)], usados: [{ mov: 1, registro: '9999999999.00' }] });
    const [r] = await localizar(9, [pix()]);
    expect(r.lancamento.id).toBe(2);

    banco({ lancamentos: [lanc(1), lanc(2)], manuais: [{ mov: 2, registro: '8888888888' }] });
    const [s] = await localizar(9, [pix()]);
    expect(s.lancamento.id).toBe(1);

    // O mesmo pagamento (Id gravado pelo desktop com ".00") não conta como "outro"
    banco({ lancamentos: [lanc(1)], usados: [{ mov: 1, registro: '9351803857.00' }] });
    const [t] = await localizar(9, [pix()]);
    expect(t.lancamento.id).toBe(1);
});

test('dois lançamentos iguais livres: vários lançamentos, o usuário escolhe', async () => {
    banco({ lancamentos: [lanc(1), lanc(2)] });
    const [r] = await localizar(9, [pix()]);
    expect(r.situacao).toBe('NAO_LOCALIZADO');
    expect(r.motivo).toBe('varios_lancamentos');
    expect(r.ocorrencias).toBe(2);
});

describe('ajuste da adquirente', () => {
    const ajuste = (extra = {}) => normalizar({
        Id: '9222164326.00', Modalidade: 'Débito', TipoTransacao: 'Cancelamento', Observacao: 'Ajuste Taxas e encargos', DataVenda: '2026-10-01',
        DataPagamento: '2026-10-02', ValorBruto: '-93.01', ValorLiquido: '-93.01', Autorizacao: '000000', Nsu: null, ResumoVenda: '63971196766', ...extra,
    });

    test('negativo, sem NSU e de cancelamento/ajuste: marcado como ajuste, com tipo, observação e resumo de venda', () => {
        expect(ajuste()).toMatchObject({ ajuste: true, tipo_transacao: 'Cancelamento', observacao: 'Ajuste Taxas e encargos', resumo_venda: '63971196766' });
        expect(ajuste({ Nsu: '3255' }).ajuste).toBe(false); // estorno de venda com NSU continua procurando o lançamento
        expect(ajuste({ ValorBruto: 93.01 }).ajuste).toBe(false);
        expect(ajuste({ TipoTransacao: 'Venda', Observacao: null }).ajuste).toBe(false);
    });

    test('não casa pela autorização "000000" com lançamento sem NSU', async () => {
        banco();
        db.query.mockImplementation(async (sql) => {
            if (/information_schema/.test(sql)) return [{ n: 1 }];
            if (/COALESCE\(cm\.DOC_CARTAO, ''\) = ''/.test(sql)) return [lanc(5, { nsu: '', autorizacao: '000000', valor_bruto: '-93.01', cartao_nome: 'VISA' })];
            return [];
        });
        const [r] = await localizar(3, [ajuste()]);
        expect(r.situacao).toBe('NAO_LOCALIZADO');
        expect(r.lancamento).toBeUndefined();
    });
});
