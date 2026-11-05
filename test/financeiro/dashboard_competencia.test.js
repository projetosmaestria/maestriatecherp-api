const Dash = require('../../services/financeiro/dashboard_competencia');

describe('dashboard de competência: filtros', () => {
    test('mês obrigatório no dashboard do mês, com ou sem zero à esquerda', () => {
        expect(Dash.lerFiltros({ mes: '7', ano: '2026' }).meses).toEqual(['07']);
        expect(() => Dash.lerFiltros({ ano: '2026' })).toThrow(Dash.ErroParametro);
        expect(() => Dash.lerFiltros({ mes: '13', ano: '2026' })).toThrow(Dash.ErroParametro);
        expect(() => Dash.lerFiltros({ mes: '01', ano: "2026' OR 1=1" })).toThrow(Dash.ErroParametro);
    });

    test('anual: meses pedidos ordenados e sem repetição; sem meses, o ano inteiro', () => {
        expect(Dash.lerFiltros({ ano: '2026', meses: '3,1,01' }, { anual: true }).meses).toEqual(['01', '03']);
        expect(Dash.lerFiltros({ ano: '2026' }, { anual: true }).meses).toEqual(Dash.MESES);
        expect(() => Dash.lerFiltros({ ano: '2026', meses: '0,5' }, { anual: true })).toThrow(Dash.ErroParametro);
    });

    test('filial, projeto e centros de custo vazios não filtram', () => {
        const f = Dash.lerFiltros({ mes: '1', ano: '2026', filial: '', projeto: '', centro_custo: '' });
        expect(f).toMatchObject({ filial: null, projeto: null, centrosCusto: [] });
        expect(Dash.lerFiltros({ mes: '1', ano: '2026', centro_custo: '1, 2,x' }).centrosCusto).toEqual([1, 2]);
    });

    test('último dia do mês', () => {
        expect(Dash.ultimoDiaDoMes('2024', '02')).toBe('2024-02-29');
        expect(Dash.ultimoDiaDoMes('2026', '12')).toBe('2026-12-31');
    });
});

describe('dashboard de competência: SQL', () => {
    const base = Dash.lerFiltros({ ano: '2026' }, { anual: true });

    test('soma no banco por mês e plano, sem o caminho lento por AGRUP_DESTINO/FILIAL', () => {
        const sql = Dash.sqlTitulos('ct_receb', 'RECEBER_ID', { ...base, filial: 2 }, null);
        expect(sql).toMatch(/GROUP BY MES, PLANO/);
        expect(sql).toMatch(/IFNULL\(P\.AGRUP_DESTINO, 0\) = 0/);
        expect(sql).toMatch(/P\.FILIAL \+ 0 = :filial/);
        expect(sql).toMatch(/P\.COMPETENCIA IN \(:competencias\)/);
        expect(sql).not.toMatch(/mv_conta_rateio/);
    });

    test('rateio lido a partir de ct_rateio pela chave do título (não depende de índice em RECEBER_ID)', () => {
        const sql = Dash.sqlTitulos('ct_receb', 'RECEBER_ID', { ...base, projeto: 3, centrosCusto: [7] }, null);
        expect(sql).toMatch(/UNION ALL/);
        expect(sql).toMatch(/FROM ct_rateio ra\s+STRAIGHT_JOIN ct_receb P ON P\.CODIGO = ra\.RECEBER_ID/);
        expect(sql).toMatch(/com_rateio\.ID IS NULL/);
        expect(sql).toMatch(/P\.ID_PROJETO = :projeto/);
        expect(sql).toMatch(/ra\.PROJETO_ID = :projeto/);
        expect(sql).toMatch(/P\.DEPART IN \(:centrosCusto\)/);
        expect(sql).toMatch(/ra\.CENTROCUSTO_ID IN \(:centrosCusto\)/);
        expect(sql).not.toMatch(/LEFT JOIN ct_rateio/);
    });

    test('mês/plano repetido nas duas partes é somado', () => {
        const mapa = Dash.porMesEPlano([{ MES: '01', PLANO: 5, VALOR: '10.50' }, { MES: '01', PLANO: '5', VALOR: '4.50' }]);
        expect(mapa.get('01').get(5)).toBe(15);
    });

    test('por data de pagamento agrupa pelo mês do pagamento', () => {
        const sql = Dash.sqlTitulos('ct_pagar', 'PAGAR_ID', { ...base, porPagamento: true }, [1, 3]);
        expect(sql).toMatch(/DATE_FORMAT\(P\.DATA_PGTO, '%m'\) AS MES/);
        expect(sql).toMatch(/P\.DATA_PGTO BETWEEN :dataInicial AND :dataFinal/);
        expect(sql).toMatch(/P\.FILIAL \+ 0 IN \(:filiais\)/);
    });
});

describe('dashboard de competência: montagem do mês', () => {
    const planos = [
        { CODIGO: 1, COD_CONTABIL: '01', NOME: 'Receitas', TIPO: 'T', RECEITA_DESPESA: 'R' },
        { CODIGO: 2, COD_CONTABIL: '01.01', NOME: 'Vendas', TIPO: 'O', RECEITA_DESPESA: 'R' },
        { CODIGO: 3, COD_CONTABIL: '01.02', NOME: 'Cancelamento de vendas', TIPO: 'O', RECEITA_DESPESA: 'R' },
        { CODIGO: 4, COD_CONTABIL: '02', NOME: 'Despesas', TIPO: 'T', RECEITA_DESPESA: 'D' },
        { CODIGO: 5, COD_CONTABIL: '02.01', NOME: 'Aluguel', TIPO: 'O', RECEITA_DESPESA: 'D' },
        { CODIGO: 6, COD_CONTABIL: '02.02', NOME: 'Energia', TIPO: 'O', RECEITA_DESPESA: 'D' },
    ];
    const linhas = (lista) => Dash.porMesEPlano(lista.map(([mes, plano, valor]) => ({ MES: mes, PLANO: plano, VALOR: valor })));

    test('pais somam os filhos, cancelamento é negativo e folha zerada some', () => {
        const receitas = linhas([['03', 2, '1000.00'], ['03', 3, '100.00'], ['04', 2, '50.00']]);
        const despesas = linhas([['03', 5, '300.00'], ['03', 5, '200.00']]);
        const mes = Dash.montarMes(Dash.prepararPlanos(planos), despesas.get('03'), receitas.get('03'), '03/2026');

        const saldo = Object.fromEntries(mes.planos.map((p) => [p.COD_CONTABIL, p.saldo]));
        expect(saldo).toEqual({ '01': '900.00', '01.01': '1000.00', '01.02': '-100.00', '02': '-500.00', '02.01': '-500.00' });
        expect(mes.planos.find((p) => p.COD_CONTABIL === '01.02')).toMatchObject({ RECEITA_DESPESA: 'D', is_cancelamento: true });
        expect(mes).toMatchObject({ competencia: '03/2026', totalReceitas: '900.00', totalDespesas: '-500.00' });
        expect(planos[2].RECEITA_DESPESA).toBe('R'); // não altera a lista compartilhada entre os meses
    });

    test('mês sem lançamentos mostra só os totalizadores, zerados', () => {
        const mes = Dash.montarMes(Dash.prepararPlanos(planos), undefined, undefined, '05/2026');
        expect(mes.planos.map((p) => p.COD_CONTABIL)).toEqual(['01', '02']);
        expect(mes).toMatchObject({ totalReceitas: '0.00', totalDespesas: '0.00' });
    });
});
