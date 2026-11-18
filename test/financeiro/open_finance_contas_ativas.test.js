/*
 * Contas ativas no Open Finance da empresa (services/financeiro/open_finance_contas_ativas.js), consultadas pelo
 * xkey chamados em /cnpj/<cnpj>/open_finance_contas_ativas. Banco simulado.
 */
jest.mock('../../services/financeiro/baixa/banco', () => ({
    FIN: () => '`x_financeiro`',
    PRI: () => '`x_principal`',
    consultar: jest.fn(),
}));

const b = require('../../services/financeiro/baixa/banco');
const service = require('../../services/financeiro/open_finance_contas_ativas');

describe('open_finance_contas_ativas.listar', () => {
    test('agrupa por filial, só com os dados de consulta', async () => {
        b.consultar.mockResolvedValueOnce([
            { codigo: 1, nome: 'Itaú PJ', banco: '341-7', agencia: '1', conta: '2', filial: 1, razao_social: 'Zeta Ltda', nome_fantasia: 'Zeta', cnpj: '11.222.333/0001-81' },
            { codigo: 2, nome: 'Sicoob', banco: '756-0', agencia: '3', conta: '4', filial: 1, razao_social: 'Zeta Ltda', nome_fantasia: 'Zeta', cnpj: '11.222.333/0001-81' },
            { codigo: 7, nome: 'Inter', banco: '077-9', agencia: '5', conta: '6', filial: 2, razao_social: 'Zeta Filial', nome_fantasia: '', cnpj: '11222333000262' },
        ]);

        const r = await service.listar();

        expect(r.total_contas).toBe(3);
        expect(r.empresas).toHaveLength(2);
        expect(r.empresas[0]).toEqual({
            filial: 1,
            cnpj: '11222333000181',
            razao_social: 'Zeta Ltda',
            nome_fantasia: 'Zeta',
            contas: [
                { codigo: 1, nome: 'Itaú PJ', banco: '341-7', agencia: '1', conta: '2' },
                { codigo: 2, nome: 'Sicoob', banco: '756-0', agencia: '3', conta: '4' },
            ],
        });
        const sql = b.consultar.mock.calls[0][0];
        // mesma regra de conta ativa das rotinas do Open Finance
        expect(sql).toMatch(/ATIVA = 'S' AND IFNULL\(c\.OPEN_FINANCE, 0\) = 1 AND IFNULL\(c\.OPENFINANCE_HASH, ''\) <> ''/);
        // não expõe hash nem id do Open Finance
        expect(sql).not.toMatch(/OPENFINANCE_HASH AS|OPENFINANCE_ID/);
    });

    test('sem conta ativa devolve lista vazia', async () => {
        b.consultar.mockResolvedValueOnce([]);
        expect(await service.listar()).toEqual({ empresas: [], total_contas: 0 });
    });
});
