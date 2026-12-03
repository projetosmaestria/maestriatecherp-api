const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const leitor = require('../../services/marketplace/mercado_livre/leitor_liberacoes');
const movimentos = require('../../services/marketplace/mercado_livre/movimentos');
const tipos = require('../../services/marketplace/mercado_livre/tipos');
const conc = require('../../services/marketplace/mercado_livre/conciliacao');

/*
 * Etapa 2 (arquivo do painel em português): leitura, chave estável, agrupamento por venda e situação de cada caso do
 * relatório fictício (test/marketplace/dados/liberacoes_pt_ficticio.csv, gerado por demo/dados/conciliacao_marketplace.js
 * --so-csv). Sem banco: os pedidos e títulos do SAX são montados aqui.
 */

const NOME = 'reserve-release-9876543210-manual-teste.csv';
const CSV = fs.readFileSync(path.join(__dirname, 'dados', 'liberacoes_pt_ficticio.csv'));
const P = (n) => `2000090000000${n}`;

/** Movimento do leitor → o formato que conciliacao.js lê do banco (marketplace_movimento). */
function comoNoBanco(lidos) {
    return movimentos.prepararMovimentos(lidos).map((m, i) => conc.movimentoDaLinha({
        ID: i + 1, GRUPO: m.grupo, TIPO: m.tipo, DESCRICAO: m.descricao, DATA_LIBERACAO: m.dataLiberacao, PEDIDO_EXTERNO: m.pedidoExterno,
        CARRINHO_EXTERNO: m.carrinhoExterno, REFERENCIA_EXTERNA: m.referenciaExterna, PAGAMENTO_ID: m.pagamentoId, VALOR_BRUTO: m.valorBruto,
        VALOR_CREDITO: m.valorCredito, VALOR_DEBITO: m.valorDebito, TARIFA_MARKETPLACE: m.tarifaMarketplace, TARIFA_PARCELAMENTO: m.tarifaParcelamento,
        TARIFA_FRETE: m.tarifaFrete, IMPOSTOS: m.impostos, CUPOM_VENDEDOR: m.cupomVendedor, SITUACAO: 'P', MOTIVO: '', LOTE_ID: null,
        TITULOS_VINCULADOS: '', ACEITAR_DIFERENCA: 'N',
    }));
}

const titulo = (id, valor, extra = {}) => ({ id, parcela: 1, vencimento: '2026-10-10', valor, saldo: valor, baixado: false, filial: 1, documento: `ML-${id}`, ...extra });
const pedido = (id, numero, titulos, extra = {}) => ({ id, numero: P(numero), filial: 1, situacao: 'FI', fulfillment: false, titulos, cliente: 10, vendedor: 2, clienteNome: 'Cliente fictício', ...extra });
const PEDIDOS = [
    pedido(1, 101, [titulo(11, 200)]),
    pedido(2, 102, [titulo(12, 149)]),
    pedido(3, 103, [titulo(13, 300)]),
    pedido(4, 104, [titulo(14, 120)]),
    pedido(5, 105, [titulo(15, 250)]),
    pedido(7, 107, [titulo(17, 180)]),
    pedido(8, 108, [], { fulfillment: true }),
    pedido(9, 109, [titulo(19, 64.9, { baixado: true, saldo: 0 })]),
    pedido(10, 110, [titulo(101, 64.95, { parcela: 1 }), titulo(102, 64.95, { parcela: 2, vencimento: '2026-11-10' })]),
    pedido(11, 111, [], { situacao: 'CA' }),
    pedido(12, 112, [titulo(112, 159)]),
];

function vendas(opcoes = {}) {
    const lido = leitor.lerArquivo(CSV, NOME);
    const grupos = conc.agrupar(comoNoBanco(lido.movimentos));
    if (opcoes.ajustar) opcoes.ajustar(grupos);
    return Object.fromEntries(grupos.map((g) => {
        const v = conc.classificarVenda(g, {
            pedidos: opcoes.pedidos || PEDIDOS, empresaId: 1, tolerancia: 0.05, titulosManuais: opcoes.manuais || new Map(),
            descontoComoDespesa: opcoes.descontoComoDespesa !== false,
        });
        return [v.numero || v.tipo, v];
    }));
}

describe('leitor: relatório do painel em português', () => {
    test('reconhece o layout, a conta do nome do arquivo, o saldo inicial e a linha de totais', () => {
        const r = leitor.lerArquivo(CSV, NOME);
        expect(r.layout).toBe('PT');
        expect(r.numeroConta).toBe('9876543210');
        expect(r.conferencia).toEqual({ saldoInicial: 1500, creditos: 2549.97, debitos: 888.5, saldoFinal: 3161.47, calculado: 3161.47, confere: true });
        expect(r.movimentos).toHaveLength(23);
        expect(r.avisos).toEqual([]);
        const desconto = r.movimentos.find((m) => m.pedidoExterno === P(102));
        expect(desconto).toMatchObject({ tipo: 'venda', valorBruto: 159, cupomVendedor: -10, tarifaMarketplace: -19.08, tarifaFrete: -21.45, valorCredito: 108.47, grupo: P(102) });
        expect(desconto.dataLiberacao).toBe('2026-10-11 15:40:11');
    });

    test('a planilha XLSX dá o mesmo resultado do CSV', () => {
        const matriz = leitor.lerCsv(CSV.toString('utf8'));
        const livro = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(livro, XLSX.utils.aoa_to_sheet(matriz), 'Sheet0');
        const xlsx = XLSX.write(livro, { type: 'buffer', bookType: 'xlsx' });
        const a = leitor.lerArquivo(CSV, NOME);
        const b = leitor.lerArquivo(xlsx, NOME.replace('.csv', '.xlsx'));
        expect(b.layout).toBe('PT');
        expect(b.conferencia).toEqual(a.conferencia);
        expect(movimentos.prepararMovimentos(b.movimentos).map((m) => m.chave)).toEqual(movimentos.prepararMovimentos(a.movimentos).map((m) => m.chave));
    });

    test('conferência que não fecha vira aviso', () => {
        const texto = CSV.toString('utf8').replace(',0.00,3161.47,', ',0.00,3000.00,');
        const r = leitor.lerArquivo(Buffer.from(texto), NOME);
        expect(r.conferencia.confere).toBe(false);
        expect(r.avisos.join(' ')).toMatch(/não fecha/);
    });

    test('classifica as descrições em português e as linhas sem pedido', () => {
        expect(tipos.tipoDaLiberacao({ descricao: 'Devolução de dinheiro', pedidoExterno: '1' })).toBe('devolucao');
        expect(tipos.tipoDaLiberacao({ descricao: 'Mediação', pedidoExterno: '1' })).toBe('reclamacao');
        expect(tipos.tipoDaLiberacao({ descricao: 'reserve_for_dispute' })).toBe('reserva');
        expect(tipos.tipoDaLiberacao({ descricao: 'pagamento', pedidoExterno: '2000' })).toBe('venda');
        expect(tipos.tipoDaLiberacao({ descricao: 'pagamento', referenciaExterna: 'MELIPAYMENTS-1', valorDebito: 9 })).toBe('cobranca');
        expect(tipos.tipoDaLiberacao({ descricao: 'pagamento', valorCredito: 50 })).toBe('credito_avulso');
        expect(tipos.tipoDaLiberacao({ descricao: 'payment', pedidoExterno: '2000' })).toBe('venda');
        expect(leitor.contaDoNome('reserve-release-1234567-manual-2026-11-11-174434.xlsx')).toBe('1234567');
        expect(leitor.contaDoNome('liberacoes.csv')).toBe('');
    });

    test('chave estável sem SOURCE_ID: reimportar dá as mesmas chaves e as linhas parecidas continuam distintas', () => {
        const a = movimentos.prepararMovimentos(leitor.lerArquivo(CSV, NOME).movimentos);
        const b = movimentos.prepararMovimentos(leitor.lerArquivo(CSV, NOME).movimentos);
        expect(a.map((m) => m.chave)).toEqual(b.map((m) => m.chave));
        expect(new Set(a.map((m) => m.chave)).size).toBe(a.length);
        // A mesma linha num período maior (outro arquivo) mantém a chave
        const maior = leitor.lerArquivo(Buffer.from(CSV.toString('utf8').replace(/\n,-171/, `\n${P(111)},0.00,Pagamento,0.00,0.00,10.00,0.00,2026-10-20T10:00:00.000-03:00,0.00,10.00,${P(111)}\n,-171`)), NOME);
        const chavesMaior = new Set(movimentos.prepararMovimentos(maior.movimentos).map((m) => m.chave));
        expect(a.every((m) => chavesMaior.has(m.chave))).toBe(true);
        expect(movimentos.baseDaChave(a.find((m) => m.tipo === 'cobranca'))).toMatch(/r:MELIPAYMENTS-00000000000042\|/);
    });
});

/*
 * O mesmo relatório do painel com o idioma da conta em inglês (25/11/2026): títulos da API (EXTERNAL_REFERENCE...),
 * data em RELEASE_DATE, sem RECORD_TYPE, colunas em outra ordem e descrições em inglês. Montado a partir do CSV fictício.
 */
const PT_PARA_EN = {
    'CÓDIGO DE REFERÊNCIA': 'EXTERNAL_REFERENCE', 'TARIFA DO MERCADO PAGO OU DO MERCADO LIVRE': 'MP_FEE_AMOUNT', 'DESCRIÇÃO': 'DESCRIPTION',
    'CUSTO DE ENVIO': 'SHIPPING_FEE_AMOUNT', 'CUSTO DE OFERECER DESCONTO': 'EFFECTIVE_COUPON_AMOUNT', 'VALOR BRUTO DA OPERAÇÃO': 'GROSS_AMOUNT',
    'TARIFA POR OFERECER PARCELAMENTO SEM JUROS': 'FINANCING_FEE_AMOUNT', 'DATA DE LIBERAÇÃO': 'RELEASE_DATE', 'VALOR LÍQUIDO DEBITADO': 'NET_DEBIT_AMOUNT',
    'VALOR LÍQUIDO CREDITADO': 'NET_CREDIT_AMOUNT', 'ID DO PEDIDO': 'ORDER_ID',
};
const DESCRICAO_EN = { Pagamento: 'Payment', 'Devolução de dinheiro': 'Refund', 'Mediação': 'Mediation' };
const ORDEM_EN = ['EXTERNAL_REFERENCE', 'MP_FEE_AMOUNT', 'DESCRIPTION', 'SHIPPING_FEE_AMOUNT', 'EFFECTIVE_COUPON_AMOUNT', 'GROSS_AMOUNT', 'RELEASE_DATE',
    'NET_DEBIT_AMOUNT', 'FINANCING_FEE_AMOUNT', 'ORDER_ID', 'NET_CREDIT_AMOUNT'];

/** Matriz do CSV fictício com os títulos trocados por `titulo(nomePt)` e as colunas na ordem `ordem` (nomes já trocados). */
function traduzir(titulo, ordem, descricoes = DESCRICAO_EN) {
    const [cab, ...linhas] = leitor.lerCsv(CSV.toString('utf8'));
    const novos = cab.map(titulo);
    const iDesc = cab.indexOf('DESCRIÇÃO');
    const pos = (ordem || novos).map((n) => novos.indexOf(n));
    return [pos.map((i) => novos[i]), ...linhas.map((l) => pos.map((i) => (i === iDesc ? (descricoes[l[i]] || l[i]) : l[i])))];
}
const csvDe = (matriz) => Buffer.from(matriz.map((l) => l.join(',')).join('\n'));

describe('leitor: relatório do painel em inglês e títulos misturados', () => {
    test('painel em inglês: formato PI, mesmo saldo, mesmos movimentos e tipos do português', () => {
        const pt = leitor.lerArquivo(CSV, NOME);
        const en = leitor.lerArquivo(csvDe(traduzir((n) => PT_PARA_EN[n], ORDEM_EN)), NOME);
        expect(en.layout).toBe('PI');
        expect(en.avisos).toEqual([]);
        expect(en.conferencia).toEqual(pt.conferencia);
        const resumo = (r) => r.movimentos.map((m) => [m.tipo, m.grupo, m.dataLiberacao, m.valorBruto, m.valorCredito, m.valorDebito, m.tarifaMarketplace, m.tarifaFrete, m.cupomVendedor]);
        expect(resumo(en)).toEqual(resumo(pt));
    });

    test('painel em inglês em XLSX (como o baixado do painel)', () => {
        const livro = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(livro, XLSX.utils.aoa_to_sheet(traduzir((n) => PT_PARA_EN[n], ORDEM_EN)), 'Sheet0');
        const r = leitor.lerArquivo(XLSX.write(livro, { type: 'buffer', bookType: 'xlsx' }), NOME.replace('.csv', '.xlsx'));
        expect(r.layout).toBe('PI');
        expect(r.conferencia.confere).toBe(true);
        expect(r.movimentos).toHaveLength(23);
    });

    test('títulos nos dois idiomas no mesmo cabeçalho são lidos (o idioma com mais títulos decide o formato)', () => {
        const misto = (n) => (['DATA DE LIBERAÇÃO', 'DESCRIÇÃO', 'ID DO PEDIDO'].includes(n) ? n : PT_PARA_EN[n]);
        const r = leitor.lerArquivo(csvDe(traduzir(misto, null, {})), NOME);
        expect(r.layout).toBe('PI');
        expect(r.conferencia.confere).toBe(true);
        expect(r.movimentos.filter((m) => m.tipo === 'venda').length).toBe(leitor.lerArquivo(CSV, NOME).movimentos.filter((m) => m.tipo === 'venda').length);
        const maisPt = (n) => (['MP_FEE_AMOUNT', 'NET_CREDIT_AMOUNT'].includes(PT_PARA_EN[n]) ? PT_PARA_EN[n] : n);
        expect(leitor.lerArquivo(csvDe(traduzir(maisPt, null, {})), NOME).layout).toBe('PT');
    });

    test('relatório da API continua EN (RECORD_TYPE) e DATE vale mais que RELEASE_DATE', () => {
        const r = leitor.lerArquivo(Buffer.from('DATE,RELEASE_DATE,RECORD_TYPE,DESCRIPTION,GROSS_AMOUNT,NET_CREDIT_AMOUNT,ORDER_ID\n'
            + '2026-10-02,2026-10-05,release,payment,100,90,2000090000000999\n'), 'x.csv');
        expect(r.layout).toBe('EN');
        expect(r.movimentos[0].dataLiberacao.slice(0, 10)).toBe('2026-10-02');
    });

    test('sem a data, a mensagem cita RELEASE_DATE no inglês e DATA DE LIBERAÇÃO no português', () => {
        expect(() => leitor.lerArquivo(Buffer.from('EXTERNAL_REFERENCE,DESCRIPTION,GROSS_AMOUNT,NET_CREDIT_AMOUNT\n1,Payment,10,9\n'), 'x.csv')).toThrow(/RELEASE_DATE/);
        expect(() => leitor.lerArquivo(Buffer.from('CÓDIGO DE REFERÊNCIA,DESCRIÇÃO,VALOR BRUTO DA OPERAÇÃO,VALOR LÍQUIDO CREDITADO\n1,Pagamento,10,9\n'), 'x.csv')).toThrow(/DATA DE LIBERAÇÃO/);
    });

    test('descrições do painel em inglês', () => {
        expect(tipos.tipoDaLiberacao({ descricao: 'Shipping fee', pedidoExterno: '1' })).toBe('frete');
        expect(tipos.tipoDaLiberacao({ descricao: 'Mediation', pedidoExterno: '1' })).toBe('reclamacao');
        expect(tipos.tipoDaLiberacao({ descricao: 'Refund', pedidoExterno: '1' })).toBe('devolucao');
        expect(tipos.tipoDaLiberacao({ descricao: 'Withdrawal' })).toBe('saque');
        expect(tipos.tipoDaLiberacao({ descricao: 'Payment', pedidoExterno: '2000' })).toBe('venda');
    });
});

describe('situação de cada venda do arquivo', () => {
    const v = vendas();

    test('venda simples: conciliável, título pelo bruto, tarifa e frete como despesas', () => {
        expect(v[P(101)]).toMatchObject({ situacao: 'CONCILIAVEL', valor_titulo: 200, liquido: 157.1, despesas: { comissao: 24, frete: 18.9, parcelamento: 0, impostos: 0 } });
        expect(v[P(101)].baixas).toEqual([expect.objectContaining({ tituloId: 11, valor: 200, desconto: 0, acrescimo: 0 })]);
        expect(v[P(101)].acoes).toContain('baixar');
    });

    test('venda com desconto: baixa pelo bruto + desconto (o valor do título)', () => {
        expect(v[P(102)]).toMatchObject({ situacao: 'CONCILIAVEL', valor_bruto: 159, desconto: -10, valor_titulo: 149, liquido: 108.47 });
        expect(v[P(102)].despesas).toMatchObject({ comissao: 19.08, frete: 21.45 });
    });

    test('venda com desconto e título pelo preço cheio: o custo de oferecer desconto vira despesa (título a pagar baixado)', () => {
        const pedidos = PEDIDOS.map((p) => (p.id === 2 ? pedido(2, 102, [titulo(12, 159)]) : p));
        const cheio = vendas({ pedidos })[P(102)];
        expect(cheio).toMatchObject({
            situacao: 'CONCILIAVEL', valor_bruto: 159, desconto: -10, valor_titulo: 159, liquido: 108.47, desconto_como_despesa: true,
            despesas: { comissao: 19.08, frete: 21.45, cupom: 10 }, total_despesas: 50.53,
        });
        expect(cheio.baixas).toEqual([expect.objectContaining({ tituloId: 12, valor: 159, desconto: 0, acrescimo: 0, parcial: false })]);
        expect(cheio.motivo).toContain('custo de oferecer desconto (R$ 10,00)');
        // a conta fecha: título − despesas = líquido liberado
        expect(Math.round((cheio.valor_titulo - cheio.total_despesas) * 100) / 100).toBe(cheio.liquido);
        // o mesmo caso no arquivo (pedido 112 do demo)
        expect(v[P(112)]).toMatchObject({ situacao: 'CONCILIAVEL', valor_titulo: 159, liquido: 109.77, despesas: { comissao: 17.88, frete: 21.35, cupom: 10 } });
        // título já com o desconto continua como antes (sem despesa de desconto)
        expect(v[P(102)].despesas.cupom).toBeUndefined();
        expect(v[P(102)].desconto_como_despesa).toBeUndefined();
    });

    test('título pelo preço cheio sem o plano do custo de desconto: fica em diferença com o aviso', () => {
        const pedidos = PEDIDOS.map((p) => (p.id === 2 ? pedido(2, 102, [titulo(12, 159)]) : p));
        const semPlano = vendas({ pedidos, descontoComoDespesa: false })[P(102)];
        expect(semPlano).toMatchObject({ situacao: 'DIFERENCA', valor_titulo: 149, aviso_parametro: 'cupom' });
        expect(semPlano.motivo).toContain('Custo de oferecer desconto');
        expect(semPlano.acoes).toEqual(['aceitar_diferenca', 'vincular', 'ignorar']);
        // aceita a diferença: baixa 149 com desconto de 10 no título (não lança a despesa)
        const aceita = vendas({ pedidos, descontoComoDespesa: false, ajustar: (gs) => gs.filter((g) => g.numero === P(102)).forEach((g) => g.movimentos.forEach((m) => { m.aceitarDiferenca = true; })) })[P(102)];
        expect(aceita).toMatchObject({ situacao: 'CONCILIAVEL', valor_titulo: 149 });
        expect(aceita.baixas).toEqual([expect.objectContaining({ valor: 149, desconto: 10 })]);
    });

    test('pendência do plano do custo de desconto na baixa', () => {
        const pedidos = PEDIDOS.map((p) => (p.id === 2 ? pedido(2, 102, [titulo(12, 159)]) : p));
        const cheio = vendas({ pedidos })[P(102)];
        const ok = Object.fromEntries(conc.TIPOS_PARAMETRO.map((t) => [t, { rotulo: t, plano: 1, centro: 0, fornecedor: 2, tipo_pagamento: 3 }]));
        expect(conc.pendenciasDaBaixa(cheio, { conta_movimento_id: 5 }, ok)).toEqual([]);
        expect(conc.pendenciasDaBaixa(cheio, { conta_movimento_id: 5 }, { ...ok, cupom: { rotulo: 'cupom', plano: 0, fornecedor: 2, tipo_pagamento: 3 } }))
            .toEqual(['cupom: plano financeiro']);
    });

    test('devolução: o reembolso do custo de oferecer desconto é separado no parâmetro do desconto', () => {
        const linha = (id, tipo, credito, debito, extra = {}) => conc.movimentoDaLinha({
            ID: id, GRUPO: P(199), TIPO: tipo, DESCRICAO: tipo, DATA_LIBERACAO: '2026-10-20 10:00:00', VALOR_BRUTO: 0, VALOR_CREDITO: credito, VALOR_DEBITO: debito,
            TARIFA_MARKETPLACE: 0, TARIFA_PARCELAMENTO: 0, TARIFA_FRETE: 0, IMPOSTOS: 0, CUPOM_VENDEDOR: 0, SITUACAO: 'P', TITULOS_VINCULADOS: '', ...extra,
        });
        const venda = { movimentos: [
            linha(1, 'venda', 109.77, 0, { VALOR_BRUTO: 159, TARIFA_MARKETPLACE: -17.88, TARIFA_FRETE: -21.35, CUPOM_VENDEDOR: -10 }),
            linha(2, 'devolucao', 49.23, 0, { TARIFA_MARKETPLACE: 17.88, TARIFA_FRETE: 21.35, CUPOM_VENDEDOR: 10 }),
            linha(3, 'reclamacao', 0, 159),
        ] };
        expect(conc.lancamentosDaDevolucao(venda).map((x) => [x.natureza, x.parametro, x.valor])).toEqual([
            ['C', 'venda', 109.77], ['C', 'comissao', 17.88], ['C', 'frete', 21.35], ['C', 'cupom', 10], ['D', 'devolucao', 159],
        ]);
    });

    test('parcelamento sem juros é despesa do vendedor', () => {
        expect(v[P(103)]).toMatchObject({ situacao: 'CONCILIAVEL', valor_titulo: 300, despesas: { comissao: 36, parcelamento: 10.81 } });
    });

    test('devolvida (mediação, reserve_for_dispute e devolução de dinheiro: líquido zero): não baixa', () => {
        expect(v[P(104)]).toMatchObject({ situacao: 'DEVOLVIDA', liquido: 0 });
        expect(v[P(104)].baixas).toEqual([]);
        expect(v[P(104)].acoes).not.toContain('baixar');
    });

    test('devolvida com a venda: conciliar devolução lança as linhas do extrato, que se anulam', () => {
        const d = v[P(104)];
        expect(d.acoes).toEqual(['conciliar_devolucao', 'avulso', 'ignorar']);
        expect(d.lancamentos_devolucao.map((x) => [x.natureza, x.parametro, x.valor])).toEqual([
            ['D', 'devolucao', 120], // mediação
            ['C', 'venda', 89.7], // liberação da venda (120 − 14,40 − 15,90)
            ['C', 'comissao', 14.4], // reembolso da tarifa
            ['C', 'frete', 15.9], // reembolso do frete
        ]);
        const saldo = d.lancamentos_devolucao.reduce((s, x) => s + (x.natureza === 'C' ? x.valor : -x.valor), 0);
        expect(Math.round(saldo * 100) / 100).toBe(0);
        // pedido faturado com título em aberto: concilia do mesmo jeito e avisa
        expect(d.aviso).toMatch(/pedido 4 tem título a receber em aberto \(ML-14\)/);
    });

    test('devolvida de pedido cancelado antes do faturamento (sem título): sem aviso, com o pedido no motivo', () => {
        const d = v[P(111)];
        expect(d).toMatchObject({ situacao: 'DEVOLVIDA', liquido: 0, aviso: '', pedido: { id: 11, situacao: 'CA' } });
        expect(d.motivo).toMatch(/pedido 11 no SAX, cancelado/);
        expect(d.acoes).toContain('conciliar_devolucao');
        // como no extrato do Mercado Pago: −259,00, +202,37 e o reembolso (31,08 + 25,55)
        expect(d.lancamentos_devolucao.map((x) => [x.natureza, x.parametro, x.valor])).toEqual([
            ['D', 'devolucao', 259], ['C', 'venda', 202.37], ['C', 'comissao', 31.08], ['C', 'frete', 25.55],
        ]);
    });

    test('pendências dos parâmetros para conciliar a devolução', () => {
        const vazio = Object.fromEntries(conc.TIPOS_PARAMETRO.map((t) => [t, { rotulo: t, plano: 0, centro: 0, fornecedor: 0, tipo_pagamento: 0 }]));
        expect(conc.pendenciasDaDevolucao(v[P(104)], { conta_movimento_id: 0 }, vazio)).toEqual([
            'a conta movimento do Mercado Pago (cadastro da conta)', 'devolucao: plano financeiro, fornecedor, tipo de pagamento',
            'venda: plano financeiro', 'comissao: plano financeiro', 'frete: plano financeiro',
        ]);
        const ok = Object.fromEntries(conc.TIPOS_PARAMETRO.map((t) => [t, { rotulo: t, plano: 1, centro: 0, fornecedor: 2, tipo_pagamento: 3 }]));
        expect(conc.pendenciasDaDevolucao(v[P(104)], { conta_movimento_id: 5 }, ok)).toEqual([]);
    });

    test('só devolução no período (sem a venda): não oferece conciliar devolução', () => {
        const r = vendas({ ajustar: (gs) => { const g = gs.find((x) => x.numero === P(104)); g.movimentos = g.movimentos.filter((m) => m.tipo !== 'venda'); } });
        expect(r[P(104)].situacao).toBe('DEVOLVIDA');
        expect(r[P(104)].acoes).not.toContain('conciliar_devolucao');
    });

    test('devolução parcial: pendente para o usuário decidir', () => {
        expect(v[P(105)]).toMatchObject({ situacao: 'DEVOLUCAO_PARCIAL', liquido: 156 });
        expect(v[P(105)].acoes).toEqual(expect.arrayContaining(['avulso', 'vincular', 'ignorar']));
    });

    test('cobrança MELIPAYMENTS e crédito sem referência: outros créditos/débitos', () => {
        expect(v.cobranca).toMatchObject({ situacao: 'OUTROS', liquido: -86.5, referencia: 'MELIPAYMENTS-00000000000042' });
        expect(v.credito_avulso).toMatchObject({ situacao: 'OUTROS', liquido: 500 });
        expect(v.cobranca.chave).toMatch(/^M\d+$/);
    });

    test('sem pedido no SAX', () => {
        expect(v[P(106)]).toMatchObject({ situacao: 'SEM_PEDIDO', valor_titulo: 99.9 });
        expect(v[P(106)].acoes).toEqual(expect.arrayContaining(['vincular', 'avulso', 'ignorar']));
    });

    test('diferença acima da tolerância e, aceita pelo usuário, vira acréscimo', () => {
        expect(v[P(107)]).toMatchObject({ situacao: 'DIFERENCA', valor_titulo: 185, diferenca: 5 });
        const aceita = vendas({ ajustar: (gs) => gs.find((g) => g.numero === P(107)).movimentos.forEach((m) => { m.aceitarDiferenca = true; }) });
        expect(aceita[P(107)]).toMatchObject({ situacao: 'CONCILIAVEL', aceitar_diferenca: true });
        expect(aceita[P(107)].baixas).toEqual([expect.objectContaining({ tituloId: 17, valor: 180, acrescimo: 5 })]);
    });

    test('Full sem título: conciliável gerando o título', () => {
        expect(v[P(108)]).toMatchObject({ situacao: 'CONCILIAVEL', gerar_titulo: true, valor_titulo: 89.9 });
    });

    test('já baixada fora da conciliação', () => {
        expect(v[P(109)].situacao).toBe('JA_BAIXADA');
    });

    test('parcelada em dois títulos: baixa as duas parcelas em ordem', () => {
        expect(v[P(110)].situacao).toBe('CONCILIAVEL');
        expect(v[P(110)].baixas.map((b) => [b.tituloId, b.valor])).toEqual([[101, 64.95], [102, 64.95]]);
    });

    test('vínculo manual da venda sem pedido a um título em aberto', () => {
        const lido = leitor.lerArquivo(CSV, NOME);
        const chave = P(106);
        const manuais = new Map([[chave, [titulo(50, 99.9, { documento: 'NF 50' })]]]);
        const r = vendas({ manuais });
        expect(r[chave]).toMatchObject({ situacao: 'CONCILIAVEL' });
        expect(r[chave].baixas).toEqual([expect.objectContaining({ tituloId: 50, valor: 99.9 })]);
        expect(lido.movimentos.length).toBeGreaterThan(0);
    });

    test('conciliada, ignorada e devolução que chega depois da baixa', () => {
        const r = vendas({
            ajustar: (gs) => {
                gs.find((g) => g.numero === P(101)).movimentos.forEach((m) => { m.situacao = 'C'; m.loteId = 7; });
                gs.find((g) => g.numero === P(103)).movimentos.forEach((m) => { m.situacao = 'I'; m.motivo = 'tratada no SAX'; });
                const g = gs.find((x) => x.numero === P(102));
                g.movimentos.forEach((m) => { m.situacao = 'C'; m.loteId = 8; });
                g.movimentos.push({ ...g.movimentos[0], id: 999, tipo: 'devolucao', situacao: 'P', valorBruto: -149, valorCredito: 0, valorDebito: 108.47, tarifaMarketplace: 0, tarifaFrete: 0 });
            },
        });
        expect(r[P(101)]).toMatchObject({ situacao: 'CONCILIADA', lotes: [7] });
        expect(r[P(103)]).toMatchObject({ situacao: 'IGNORADA', motivo: 'tratada no SAX' });
        expect(r[P(102)].situacao).toBe('DEVOLVIDA');
        expect(r[P(102)].motivo).toMatch(/lote 8/);
    });

    test('pendências dos parâmetros para baixar', () => {
        const params = Object.fromEntries(conc.TIPOS_PARAMETRO.map((t) => [t, { rotulo: t, plano: 0, centro: 0, fornecedor: 0, tipo_pagamento: 0 }]));
        expect(conc.pendenciasDaBaixa(v[P(101)], { conta_movimento_id: 0 }, params)).toEqual([
            'a conta movimento do Mercado Pago (cadastro da conta)', 'comissao: plano financeiro, fornecedor, tipo de pagamento', 'frete: plano financeiro, fornecedor, tipo de pagamento',
        ]);
        const ok = Object.fromEntries(conc.TIPOS_PARAMETRO.map((t) => [t, { rotulo: t, plano: 1, centro: 0, fornecedor: 2, tipo_pagamento: 3 }]));
        expect(conc.pendenciasDaBaixa(v[P(101)], { conta_movimento_id: 5 }, ok)).toEqual([]);
        expect(conc.pendenciasDaBaixa(v[P(108)], { conta_movimento_id: 5 }, { ...ok, venda: { plano: 0 } })).toEqual(['Venda (Full sem título): plano financeiro do título gerado']);
    });

    test('a soma das vendas fecha com o líquido do arquivo', () => {
        const lido = leitor.lerArquivo(CSV, NOME);
        const total = Object.values(v).reduce((s, x) => s + x.liquido, 0);
        expect(Math.round(total * 100) / 100).toBe(Math.round((lido.conferencia.creditos - lido.conferencia.debitos) * 100) / 100);
    });
});
