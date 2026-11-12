const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const leitor = require('../../services/marketplace/mercado_livre/leitor_liberacoes');

// Arquivo fictício com as colunas da documentação do relatório de liberações (nenhum dado real)
const CSV = fs.readFileSync(path.join(__dirname, 'dados', 'liberacoes_ficticio.csv'));

describe('leitor do relatório de liberações', () => {
    test('lê o CSV, separa as linhas de saldo e confere o saldo final', () => {
        const r = leitor.lerArquivo(CSV, 'liberacoes.csv');
        expect(r.movimentos).toHaveLength(6);
        expect(r.conferencia).toEqual({ saldoInicial: 1000, creditos: 297.5, debitos: 797.5, saldoFinal: 500, calculado: 500, confere: true });
        expect(r.avisos).toEqual([]);
        expect(r.periodo).toEqual({ inicio: '2026-10-01 09:15:20', fim: '2026-10-03 08:00:00' });
    });

    test('normaliza a venda com pedido, carrinho, envio, tarifas e datas em hora de Brasília', () => {
        const [venda, segunda, terceira] = leitor.lerArquivo(CSV, 'x.csv').movimentos;
        expect(venda).toMatchObject({
            tipo: 'venda', descricao: 'payment', tipoRegistro: 'release', pagamentoId: '90000000001', pedidoExterno: '2000000000000001',
            carrinhoExterno: '', envioExterno: '40000000001', valorBruto: 200, valorCredito: 170, valorDebito: 0,
            tarifaMarketplace: -24, tarifaFrete: -6, tarifaParcelamento: 0, saldo: 1170, parcelas: 1, moeda: 'BRL',
            dataLiberacao: '2026-10-01 09:15:20', dataLiberacaoUtc: '2026-10-01T12:15:20.000Z', dataTransacao: '2026-09-17 14:02:11',
            sku: 'SKU-FICT-01', modoEnvio: 'me2', meioPagamento: 'pix',
        });
        expect(segunda.carrinhoExterno).toBe('3000000000000009');
        expect(segunda.tarifaParcelamento).toBe(-3);
        expect(terceira.sku).toBe('SKU, com vírgula');
        expect(venda.dados.ORDER_ID).toBe('2000000000000001');
    });

    test('classifica devolução, antecipação e saque mantendo o sinal do relatório', () => {
        const m = leitor.lerArquivo(CSV, 'x.csv').movimentos;
        const devolucao = m.find((x) => x.descricao === 'refund');
        expect(devolucao).toMatchObject({ tipo: 'devolucao', valorBruto: -100, valorDebito: 95, tarifaMarketplace: 12 });
        expect(m.find((x) => x.descricao === 'fee_release_in_advance').tipo).toBe('antecipacao');
        expect(m.find((x) => x.descricao === 'payout').tipo).toBe('saque');
    });

    test('aceita ponto e vírgula, decimal com vírgula, BOM e Latin-1', () => {
        const texto = '﻿DATE;DESCRIPTION;GROSS_AMOUNT;NET_CREDIT_AMOUNT;NET_DEBIT_AMOUNT;ORDER_ID;PRODUCT_SKU\n'
            + '05/10/2026 14:30:00;payment;1.234,56;1.100,00;0;2000000000000077;Caneca média\n';
        const r = leitor.lerArquivo(Buffer.from(texto, 'latin1'), 'x.csv');
        expect(r.movimentos[0]).toMatchObject({ valorBruto: 1234.56, valorCredito: 1100, dataLiberacao: '2026-10-05 14:30:00', pedidoExterno: '2000000000000077', sku: 'Caneca média' });
        expect(r.avisos.join(' ')).toMatch(/BALANCE_AMOUNT/);
        expect(r.conferencia.confere).toBeNull();
        const comBom = leitor.lerArquivo(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(texto, 'utf8')]), 'x.csv');
        expect(comBom.movimentos[0].sku).toBe('Caneca média');
    });

    test('lê a mesma planilha em XLSX (números e identificadores longos)', () => {
        const matriz = leitor.lerCsv(CSV.toString('utf8')).map((l, i) => (i === 0 ? l : l.map((c, j) => (j === 22 && c ? Number(c) : c))));
        const livro = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(livro, XLSX.utils.aoa_to_sheet(matriz), 'Liberações');
        const buffer = XLSX.write(livro, { type: 'buffer', bookType: 'xlsx' });
        const r = leitor.lerArquivo(buffer, 'liberacoes.xlsx');
        expect(r.movimentos).toHaveLength(6);
        expect(r.movimentos[0].pedidoExterno).toBe('2000000000000001');
        expect(r.conferencia.confere).toBe(true);
    });

    test('sem as colunas mínimas, explica o que falta', () => {
        expect(() => leitor.lerArquivo(Buffer.from('PEDIDO;VALOR\n1;2\n'), 'x.csv')).toThrow(/Faltam as colunas: DATE/);
        expect(() => leitor.lerArquivo(Buffer.alloc(0), 'x.csv')).toThrow(/vazio/);
    });

    test('sem colunas de crédito/débito, o líquido vem do bruto menos as tarifas', () => {
        const r = leitor.lerArquivo(Buffer.from('DATE,DESCRIPTION,GROSS_AMOUNT,MP_FEE_AMOUNT,EXTERNAL_REFERENCE\n2026-10-01,payment,100,-10,ABC\n'), 'x.csv');
        expect(r.movimentos[0]).toMatchObject({ valorCredito: 90, valorDebito: 0, referenciaExterna: 'ABC' });
        expect(r.avisos.join(' ')).not.toMatch(/ORDER_ID e EXTERNAL_REFERENCE/);
    });

    test('números e datas avulsos', () => {
        expect(leitor.numero('1,234.50')).toBe(1234.5);
        expect(leitor.numero('-12,3')).toBe(-12.3);
        expect(leitor.numero('')).toBe(0);
        expect(leitor.identificador(2000000000000001)).toBe('2000000000000001');
        expect(leitor.identificador('2000000000000001.0')).toBe('2000000000000001');
        expect(leitor.data('2026-10-01T10:00:00.000-04:00')).toEqual({ utc: '2026-10-01T14:00:00.000Z', local: '2026-10-01 11:00:00' });
        expect(leitor.data('lixo')).toBeNull();
    });
});
