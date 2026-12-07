const Caixa = require('../../services/financeiro/dashboard_caixa');

const PLANOS = [
    { CODIGO: 1, COD_CONTABIL: '01', NOME: 'Receitas', RECEITA_DESPESA: 'R', ATIVO: 'S', TIPO: 'T' },
    { CODIGO: 2, COD_CONTABIL: '01.01', NOME: 'Vendas', RECEITA_DESPESA: 'R', ATIVO: 'S', TIPO: 'O' },
    { CODIGO: 3, COD_CONTABIL: '02', NOME: 'Despesas', RECEITA_DESPESA: 'D', ATIVO: 'S', TIPO: 'T' },
    { CODIGO: 4, COD_CONTABIL: '02.01', NOME: 'Aluguel', RECEITA_DESPESA: 'D', ATIVO: 'S', TIPO: 'O' },
    { CODIGO: 5, COD_CONTABIL: '02.10', NOME: 'Transferências', RECEITA_DESPESA: 'D', ATIVO: 'S', TIPO: 'O' },
    { CODIGO: 6, COD_CONTABIL: '02.02', NOME: 'Sem uso', RECEITA_DESPESA: 'D', ATIVO: 'S', TIPO: 'O' },
    { CODIGO: 7, COD_CONTABIL: '03.01.004', NOME: 'Pai que não existe', RECEITA_DESPESA: 'D', ATIVO: 'S', TIPO: 'O' },
];

describe('dashboard caixa: filtros', () => {
    const hoje = '2026-12-05';

    test('período padrão é o mês atual; datas invertidas são trocadas', () => {
        expect(Caixa.lerFiltros({}, { hoje })).toMatchObject({ ini: '2026-12-01', fim: '2026-12-31', anual: false });
        expect(Caixa.lerFiltros({ data_inicial: '2026-02-28', data_final: '2026-02-01' }, { hoje })).toMatchObject({ ini: '2026-02-01', fim: '2026-02-28' });
    });

    test('período de até um ano', () => {
        expect(() => Caixa.lerFiltros({ data_inicial: '2025-01-01', data_final: '2026-01-02' }, { hoje })).toThrow(Caixa.ErroParametro);
        expect(() => Caixa.lerFiltros({ data_inicial: '2024-01-01', data_final: '2024-12-31' }, { hoje })).not.toThrow();
    });

    test('anual: o ano inteiro; ano inválido é recusado', () => {
        expect(Caixa.lerFiltros({ ano: '2025' }, { anual: true, hoje })).toMatchObject({ ano: 2025, ini: '2025-01-01', fim: '2025-12-31' });
        expect(Caixa.lerFiltros({}, { anual: true, hoje }).ano).toBe(2026);
        expect(() => Caixa.lerFiltros({ ano: '1800' }, { anual: true, hoje })).toThrow(Caixa.ErroParametro);
    });

    test('tipo de conta só B ou F; filial e projeto vazios não filtram', () => {
        expect(Caixa.lerFiltros({ tipo_conta: 'C' }, { hoje }).tipoConta).toBe('');
        expect(Caixa.lerFiltros({ tipo_conta: 'F' }, { hoje }).tipoConta).toBe('F');
        expect(Caixa.lerFiltros({ filial: '', projeto: "1' OR 1=1" }, { hoje })).toMatchObject({ filial: null, projeto: null });
    });
});

describe('dashboard caixa: árvore', () => {
    const linhas = [
        { MES: '01', PLANO: 2, CD: 'C', VALOR: '1000.00' },
        { MES: '01', PLANO: 4, CD: 'D', VALOR: '300.00' },
        { MES: '02', PLANO: 4, CD: 'D', VALOR: '300.00' },
        // Transferência: sai de uma conta e entra na outra, no mesmo plano
        { MES: '02', PLANO: 5, CD: 'D', VALOR: '50.00' },
        { MES: '02', PLANO: 5, CD: 'C', VALOR: '50.00' },
        // Plano que não existe mais
        { MES: '02', PLANO: 999, CD: 'D', VALOR: '10.00' },
        { MES: '02', PLANO: 7, CD: 'D', VALOR: '5.00' },
    ];
    const colunas = ['01', '02'];
    const arvore = Caixa.montarArvore(linhas, PLANOS, { colunas, todosPlanos: false });
    const no = (c) => arvore.find((p) => p.cod_contabil === c);

    test('pais somam os filhos; crédito é entrada e débito é saída', () => {
        expect(no('01').entradas).toEqual([1000, 0]);
        expect(no('02').saidas).toEqual([300, 350]);
        expect(no('02').entradas).toEqual([0, 50]);
        expect(no('02').saldo).toEqual([-300, -300]);
        expect(no('02').total).toBe(-600);
        expect(no('02').tem_filhos).toBe(true);
        expect(no('02.01').tem_filhos).toBe(false);
    });

    test('transferência entra pelo plano do lançamento e se anula nele', () => {
        expect(no('02.10')).toMatchObject({ total_entradas: 50, total_saidas: 50, total: 0 });
    });

    test('plano inexistente vai para "Sem plano financeiro", no fim; plano sem pai na lista vira raiz', () => {
        expect(arvore[arvore.length - 1]).toMatchObject({ cod_contabil: '—', nome: 'Sem plano financeiro', total_saidas: 10, nivel: 1 });
        expect(no('03.01.004')).toMatchObject({ total_saidas: 5, nivel: 3 });
    });

    test('sem todos_planos, só os planos com valor; com ele, também os ativos sem movimento', () => {
        expect(no('02.02')).toBeUndefined();
        const todos = Caixa.montarArvore(linhas, PLANOS, { colunas, todosPlanos: true });
        expect(todos.find((p) => p.cod_contabil === '02.02')).toMatchObject({ total: 0 });
    });

    test('ordem natural do código contábil', () => {
        expect(arvore.map((p) => p.cod_contabil)).toEqual(['01', '01.01', '02', '02.01', '02.10', '03.01.004', '—']);
        expect(Caixa.compararCodigo('1.2', '1.10')).toBeLessThan(0);
    });

    test('totais por coluna contam cada lançamento uma vez (não os pais)', () => {
        expect(Caixa.totaisPorColuna(linhas, colunas)).toEqual([
            { coluna: '01', entradas: 1000, saidas: 300, resultado: 700 },
            { coluna: '02', entradas: 50, saidas: 365, resultado: -315 },
        ]);
    });
});
