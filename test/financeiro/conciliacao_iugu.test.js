/*
 * Conciliação de cartões pela planilha da Iugu, sem banco e com dados fictícios: leitura (services/financeiro/iugu/leitor.js)
 * e regra de localização pelo código da fatura (services/financeiro/iugu/localizacao.js).
 * Rodar: npx jest test/financeiro/conciliacao_iugu
 */
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', chave: () => 'x', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));

const XLSX = require('xlsx');
const { ler, ErroArquivo } = require('../../services/financeiro/iugu/leitor');
const { escolher, separarDisputados, trechoIgual } = require('../../services/financeiro/iugu/localizacao');

const A = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';
const B = '0F1E2D3C4B5A69788796A5B4C3D2E1F0';
const TITULOS = ['Data', 'Saldo Inicial', 'Valor', 'Saldo Final', 'Histórico', 'Tipo de Movimentação', 'Código', 'Referência', 'E-mail', 'Nome Cliente'];

/** Monta as linhas com o saldo encadeado a partir de [data, valor, histórico, tipo, código, referência]. */
function linhas(movs, saldo = 100) {
    let s = Math.round(saldo * 100);
    return [TITULOS, ...movs.map(([d, v, h, t, c, r]) => {
        const inicial = s; s += Math.round(v * 100);
        return [d, inicial / 100, v, s / 100, h, t, c, r, 'cliente@exemplo.com', null];
    })];
}
const arquivo = (aoa, tipo = 'biff8') => {
    const w = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(aoa), 'Worksheet1');
    return XLSX.write(w, { type: 'buffer', bookType: tipo });
};
const BASE = [
    [46359, 110.02, `Fatura ${A} Parcela: 1/3`, 'Fatura', A, 4700000001],
    [46359, -4.13, `Tarifas - Fatura ${A} Parcela: 1/3`, 'Fatura', A, 4700000001],
    [46360, 300, `Fatura ${B} Parcela: Unica`, 'Fatura', B, 4700000002],
    [46360, -8.25, `Tarifas - Fatura ${B} Parcela: Unica`, 'Fatura', B, 4700000002],
    [46366, -50, 'Tarifas - Debito ref. utilizacao do meio de pagamento - Competencia 11/26', 'Tarifa', 'C'.repeat(32), 4700000003],
];

describe('leitor', () => {
    test.each(['biff8', 'xlsx'])('junta a fatura e a tarifa num pagamento e separa a tarifa mensal (%s)', (tipo) => {
        const r = ler(arquivo(linhas(BASE), tipo), 'mov.xls');
        expect(r).toMatchObject({ data_inicial: '2026-12-03', data_final: '2026-12-10', linhas: 5, ignoradas: [], saldo: { confere: true, inicial: 100, final: 447.64 } });
        expect(r.itens).toHaveLength(3);
        expect(r.itens[0]).toMatchObject({ id: 'IUGU:4700000001', id_pagamento: A, nsu: 'A1B2C3', parcela: 1, total_parcelas: 3, valor_bruto: 110.02, valor_taxa: 4.13, taxa: 3.75, valor_liquido: 105.89, ajuste: false });
        expect(r.itens[1]).toMatchObject({ parcela: 1, total_parcelas: 1, taxa: 2.75, valor_liquido: 291.75 });
        expect(r.itens[2]).toMatchObject({ id: 'IUGU:4700000003', ajuste: true, valor_bruto: -50, nsu: '' });
    });

    test('CSV com data e valor brasileiros não troca o dia pelo mês', () => {
        const csv = [TITULOS.join(';'), `03/12/2026;1.000,00;56,00;1.056,00;Fatura ${A} Parcela: 2/6;Fatura;${A};4700000001;;`].join('\n');
        const r = ler(Buffer.from(csv), 'mov.csv');
        expect(r.itens[0]).toMatchObject({ data_pagamento: '2026-12-03', valor_bruto: 56, parcela: 2, total_parcelas: 6 });
        expect(r.saldo).toEqual({ confere: true, inicial: 1000, final: 1056 });
    });

    test('aceita a ordem inversa e recusa planilha com linha faltando ou valor alterado', () => {
        const l = linhas(BASE);
        expect(ler(arquivo([l[0], ...l.slice(1).reverse()]), 'a.xls').saldo).toEqual({ confere: true, inicial: 100, final: 447.64 });
        expect(() => ler(arquivo([...l.slice(0, 2), ...l.slice(3)]), 'a.xls')).toThrow(/saldo da planilha não fecha/);
        const alterada = l.map((x) => [...x]); alterada[3][2] = 301;
        expect(() => ler(arquivo(alterada), 'a.xls')).toThrow(ErroArquivo);
    });

    test('saque, estorno e tarifa de fatura que não está no arquivo são só informados', () => {
        const r = ler(arquivo(linhas([...BASE,
            [46367, -200, 'Saque para conta bancaria', 'Saque', 'D'.repeat(32), 4700000004],
            [46367, -56, `Estorno - Fatura ${A}`, 'Fatura', A, 4700000005],
            [46367, -2.1, `Tarifas - Fatura ${'E'.repeat(32)} Parcela: 2/6`, 'Fatura', 'E'.repeat(32), 4700000006]])), 'a.xls');
        expect(r.itens).toHaveLength(3);
        expect(r.ignoradas.map((i) => i.valor)).toEqual([-200, -56, -2.1]);
    });

    test('recusa outro arquivo', () => {
        expect(() => ler(arquivo([['Nome', 'Idade'], ['x', 1]]), 'a.xls')).toThrow(/não parece ser a planilha/);
        expect(() => ler(arquivo([['Data', 'Histórico', 'Código'], [46359, 'x', 'y']]), 'a.xls')).toThrow(/Valor, Referência/);
    });
});

describe('localização pelo código', () => {
    const p = { id: 'IUGU:1', id_pagamento: A, parcela: 2, valor_bruto: 109.99, data_pagamento: '2026-12-07' };
    const l = (o) => ({ mov: 1, nsu: 'A1B2C3', controle: null, parcela: 2, valor_bruto: 110, data_lancamento: '2026-10-06', baixado: 'N', ...o });

    test('código inteiro ou começo dele (6 ou mais) no NSU ou no Controle do cartão', () => {
        expect(trechoIgual(A, { nsu: 'a1b2c3' })).toBe(6);
        expect(trechoIgual(A, { nsu: 'A1B2C3D ' })).toBe(7);
        expect(trechoIgual(A, { nsu: '123', controle: A })).toBe(32);
        expect(trechoIgual(A, { nsu: 'A1B2C' })).toBe(0);
        expect(trechoIgual(A, { nsu: 'A1B2C4' })).toBe(0);
        expect(trechoIgual(A, { nsu: '', controle: null })).toBe(0);
    });

    test('mesma parcela, com até 5 centavos de diferença', () => {
        expect(escolher(p, [l({ mov: 1, parcela: 1 }), l({ mov: 2 }), l({ mov: 3, parcela: 3 })]).escolhida.mov).toBe(2);
        expect(escolher(p, [l({ valor_bruto: 110.04 })]).escolhida).toBeTruthy();
        expect(escolher(p, [l({ valor_bruto: 110.05 })])).toMatchObject({ motivo: 'diferenca_valor', diferenca: -0.06 });
    });

    test('não escolhe sozinho: outra parcela, repetido ou sem código', () => {
        expect(escolher(p, [l({ parcela: 1 })]).motivo).toBe('parcela_diferente');
        expect(escolher(p, [l({ mov: 1 }), l({ mov: 2 })]).motivo).toBe('varios_lancamentos');
        expect(escolher(p, [l({ nsu: '999999' })]).motivo).toBe('sem_lancamento');
    });

    test('o trecho mais longo vence e venda antiga com o mesmo começo não entra', () => {
        expect(escolher(p, [l({ mov: 1 }), l({ mov: 2, controle: A })]).escolhida.mov).toBe(2);
        expect(escolher(p, [l({ mov: 1, data_lancamento: '2025-03-01' }), l({ mov: 2 })]).escolhida.mov).toBe(2);
    });

    test('um lançamento em aberto para duas faturas vai para conferência; o vínculo manual fica', () => {
        const i = (o) => ({ situacao: 'LOCALIZADO', lancamento: { id: 9 }, ja_baixado: false, ...o });
        const [a, b] = separarDisputados([i({ vinculo_manual: true }), i({})]);
        expect(a.situacao).toBe('LOCALIZADO');
        expect(b).toMatchObject({ situacao: 'NAO_LOCALIZADO', motivo: 'lancamento_disputado', candidatos: [{ id: 9 }] });
        expect(b.lancamento).toBeUndefined();
    });
});
