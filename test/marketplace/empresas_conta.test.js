const fs = require('fs');
const path = require('path');
const leitor = require('../../services/marketplace/mercado_livre/leitor_liberacoes');
const movimentos = require('../../services/marketplace/mercado_livre/movimentos');
const conc = require('../../services/marketplace/mercado_livre/conciliacao');
const contas = require('../../services/marketplace/mercado_livre/contas');
const localizacao = require('../../services/marketplace/mercado_livre/localizacao');
const baixa = require('../../services/financeiro/baixa');
const { casar } = require('../../services/marketplace/mercado_livre/casamento');

/*
 * Chamado 52438 (RS Connect): o relatório do Mercado Livre vem na conta da Matriz (empresa 1), mas a nota e o título da
 * venda são da filial de SP (empresa 5). Com a empresa 5 em "Empresas que faturam por esta conta", a venda casa com o
 * pedido da filial, o vínculo manual aceita o título dela e as tarifas viram títulos a pagar da filial.
 */

const NOME = 'reserve-release-9876543210-manual-teste.csv';
const CSV = fs.readFileSync(path.join(__dirname, 'dados', 'liberacoes_pt_ficticio.csv'));
const P = (n) => `2000090000000${n}`;

function grupos() {
    const lido = leitor.lerArquivo(CSV, NOME);
    const linhas = movimentos.prepararMovimentos(lido.movimentos).map((m, i) => conc.movimentoDaLinha({
        ID: i + 1, GRUPO: m.grupo, TIPO: m.tipo, DESCRICAO: m.descricao, DATA_LIBERACAO: m.dataLiberacao, PEDIDO_EXTERNO: m.pedidoExterno,
        CARRINHO_EXTERNO: m.carrinhoExterno, REFERENCIA_EXTERNA: m.referenciaExterna, PAGAMENTO_ID: m.pagamentoId, VALOR_BRUTO: m.valorBruto,
        VALOR_CREDITO: m.valorCredito, VALOR_DEBITO: m.valorDebito, TARIFA_MARKETPLACE: m.tarifaMarketplace, TARIFA_PARCELAMENTO: m.tarifaParcelamento,
        TARIFA_FRETE: m.tarifaFrete, IMPOSTOS: m.impostos, CUPOM_VENDEDOR: m.cupomVendedor, SITUACAO: 'P', MOTIVO: '', LOTE_ID: null,
        TITULOS_VINCULADOS: '', ACEITAR_DIFERENCA: 'N',
    }));
    return conc.agrupar(linhas);
}

const titulo = (id, valor, filial) => ({ id, parcela: 1, vencimento: '2026-10-10', valor, saldo: valor, baixado: false, filial, documento: `ML-${id}` });
const pedidoSP = { id: 18807, numero: P(101), filial: 5, situacao: 'FI', fulfillment: false, titulos: [titulo(32475, 200, 5)], cliente: 10, vendedor: 2, clienteNome: 'Cliente fictício' };

function venda101(empresas) {
    const g = grupos().find((x) => x.numero === P(101));
    return conc.classificarVenda(g, { pedidos: [pedidoSP], empresaId: 1, empresas, tolerancia: 0.05 });
}

describe('empresas que faturam pela conta (chamado 52438)', () => {
    test('lista de empresas da conta: a da conta primeiro, sem repetir, ignorando códigos inválidos', () => {
        expect(contas.listaEmpresas('5, 7;5 x 0')).toEqual([5, 7]);
        expect(contas.listaEmpresas(['3', 2, -1])).toEqual([2, 3]);
        expect(contas.empresasDaConta({ empresa_id: 1, empresas_faturamento: '5,1' })).toEqual([1, 5]);
        expect(contas.empresasDaConta({ empresa_id: 1, empresas_faturamento: [] })).toEqual([1]);
        expect(contas.empresasDaConta({ empresa_id: 1, empresas_faturamento: '' })).toEqual([1]);
    });

    test('sem a filial na conta, o pedido da filial fica em "Verificar no MaestriaTech" com o caminho para incluir a empresa', () => {
        const v = venda101([1]);
        expect(v.situacao).toBe('VERIFICAR');
        expect(v.motivo).toMatch(/empresa 5, que não fatura por esta conta \(empresas da conta: 1\)/);
        expect(v.motivo).toMatch(/Empresas que faturam por esta conta/);
    });

    test('com a filial na conta, a venda casa com o pedido e o título da filial', () => {
        const v = venda101([1, 5]);
        expect(v.situacao).toBe('CONCILIAVEL');
        expect(v.pedido).toMatchObject({ id: 18807, filial: 5 });
        expect(v.baixas[0]).toMatchObject({ tituloId: 32475 });
    });

    test('casamento direto: número repetido fica com o pedido das empresas da conta', () => {
        const venda = { id: 1, tipo: 'venda', pedidoExterno: 'P1', valorBruto: 100 };
        const pedidos = [
            { id: 20, numero: 'P1', filial: 5, titulos: [{ id: 201, parcela: 1, valor: 100, saldo: 100 }] },
            { id: 21, numero: 'P1', filial: 7, titulos: [{ id: 211, parcela: 1, valor: 100, saldo: 100 }] },
        ];
        expect(casar([venda], pedidos, { empresaId: 1, empresas: [1, 5] }).grupos[0]).toMatchObject({ situacao: 'CASADO', pedidoId: 20 });
        expect(casar([venda], pedidos, { empresaId: 1 }).grupos[0]).toMatchObject({ situacao: 'AMBIGUO' });
    });

    test('empresa dos lançamentos: a do pedido ou do título quando fatura pela conta; senão, a da conta', () => {
        const conta = { empresa_id: 1, empresas_faturamento: [5] };
        expect(conc.filialDaVenda({ pedido: { filial: 5 } }, conta)).toBe(5);
        expect(conc.filialDaVenda({ pedido: null, titulos: [{ filial: 5 }] }, conta)).toBe(5);
        expect(conc.filialDaVenda({ pedido: { filial: 7 } }, conta)).toBe(1);
        expect(conc.filialDaVenda({ pedido: null, titulos: [] }, conta)).toBe(1);
    });

    describe('vínculo manual', () => {
        beforeEach(() => {
            jest.spyOn(baixa.banco, 'emTransacao').mockImplementation((t, fn) => fn(null));
            jest.spyOn(localizacao, 'titulosPorCodigo').mockResolvedValue([
                { id: 32475, filial: 5, baixado: false }, { id: 40000, filial: 7, baixado: false },
            ]);
        });
        afterEach(() => jest.restoreAllMocks());

        test('recusa título de empresa que não fatura pela conta', async () => {
            await expect(conc.vincular({ id: 1, empresa_id: 1, empresas_faturamento: [] }, { chave: P(101), titulos: [32475] }))
                .rejects.toMatchObject({ status: 422, message: expect.stringMatching(/empresa 5, que não fatura por esta conta/) });
        });

        test('recusa título de empresa não liberada ao usuário', async () => {
            await expect(conc.vincular({ id: 1, empresa_id: 1, empresas_faturamento: [5] }, { chave: P(101), titulos: [32475], liberadas: [1] }))
                .rejects.toMatchObject({ status: 422, message: expect.stringMatching(/não está liberada para você/) });
        });

        test('aceita título da filial que fatura pela conta e grava o vínculo na venda', async () => {
            jest.spyOn(baixa.banco, 'PRI').mockReturnValue('teste_principal');
            const executar = jest.spyOn(baixa.banco, 'executar').mockResolvedValue(null);
            jest.spyOn(baixa.banco, 'consultar').mockResolvedValue([{ ID: 7, GRUPO: P(101), TIPO: 'venda', SITUACAO: 'P', VALOR_BRUTO: 200, TITULOS_VINCULADOS: '', ACEITAR_DIFERENCA: 'N' }]);
            const r = await conc.vincular({ id: 1, empresa_id: 1, empresas_faturamento: [5] }, { chave: P(101), titulos: [32475], liberadas: null });
            expect(r).toMatchObject({ chave: P(101), titulos: [32475], movimentos: [7] });
            expect(executar.mock.calls[0][1]).toMatchObject({ TITULOS_VINCULADOS: '32475', ids: [7] });
        });
    });
});
