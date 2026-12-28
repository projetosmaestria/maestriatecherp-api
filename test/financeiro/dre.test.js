// Sem banco: o prefixo da empresa e as conexões são falsos (as consultas usadas nos testes são respondidas por jest.fn)
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, config: () => '0', porEmpresa: (criar) => () => criar(), multiEmpresa: () => false }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));
jest.mock('../../models/financeiro/dre_variavel', () => ({}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));

const calculo = require('../../services/financeiro/dre_calculo');
const cmv = require('../../services/financeiro/dre_cmv');
const dre = require('../../services/financeiro/dre');
const Dash = require('../../services/financeiro/dashboard_competencia');
const filiais = require('../../utils/filiais_usuario');
const bancoFinanceiro = require('../../databases/sq_financeiro');

afterEach(() => jest.restoreAllMocks());

describe('DRE: fórmulas dos modelos', () => {
	const contas = (ordem, nome = `Bloco ${ordem}`) => ({ ordem, nome, tipo: 'contas', contas: [1] });
	const formula = (ordem, refs) => ({ ordem, nome: `Fórmula ${ordem}`, tipo: 'formula', formula: refs.map((r) => ({ bloco_ordem: r, operador: '+' })) });

	test('fórmula só com blocos anteriores é aceita', () => {
		expect(calculo.validarBlocos([contas(1), contas(2), formula(3, [1, 2])])).toEqual([]);
	});

	test('fórmula que usa bloco seguinte, o próprio bloco ou repete um bloco é recusada', () => {
		const problemas = calculo.validarBlocos([contas(1), formula(2, [2, 3, 1, 1]), contas(3)]);
		expect(problemas.join(' ')).toMatch(/não pode usar o próprio bloco/);
		expect(problemas.join(' ')).toMatch(/só pode usar blocos anteriores \(usa o bloco 3\)/);
		expect(problemas.join(' ')).toMatch(/bloco 1 aparece mais de uma vez/);
	});

	test('fórmula sem blocos, conta sem plano, variável sem escolha e posição repetida', () => {
		const problemas = calculo.validarBlocos([
			{ ordem: 1, nome: 'A', tipo: 'contas', contas: [] },
			{ ordem: 1, nome: 'B', tipo: 'variavel' },
			{ ordem: 3, nome: 'C', tipo: 'formula', formula: [] },
		]).join(' ');
		expect(problemas).toMatch(/escolha ao menos uma conta/);
		expect(problemas).toMatch(/selecione uma variável/);
		expect(problemas).toMatch(/precisa de ao menos um bloco/);
		expect(problemas).toMatch(/mais de um bloco na posição 1/);
	});
});

describe('DRE: cálculo das linhas', () => {
	const blocos = [
		{ ordem: 1, nome: 'Receita bruta', tipo: 'contas', sinal: '+' },
		{ ordem: 2, nome: 'Impostos', tipo: 'contas', sinal: '-' },
		{ ordem: 3, nome: 'Receita líquida', tipo: 'formula', sinal: '+', formula: [{ bloco_ordem: 1, operador: '+' }, { bloco_ordem: 2, operador: '-' }] },
		{ ordem: 4, nome: 'CMV', tipo: 'variavel', sinal: '-' },
		{ ordem: 5, nome: 'Lucro bruto', tipo: 'formula', sinal: '+', formula: [{ bloco_ordem: 3, operador: '+' }, { bloco_ordem: 4, operador: '-' }] },
		{ ordem: 6, nome: 'Ajuste', tipo: 'formula', sinal: '+', formula: [{ bloco_ordem: 5, operador: '-' }] },
	];

	test('sinal do bloco vale (sem a regra pelo nome do plano) e "-" na fórmula abate', () => {
		const v = calculo.calcularPeriodo(blocos, { 1: 1000, 2: 150, 4: 400 });
		expect(v).toEqual({ 1: 1000, 2: -150, 3: 850, 4: -400, 5: 450, 6: -450 });
		// Conta de despesa (saldo negativo) com sinal "-" continua negativa; receita com "-" vira negativa
		expect(calculo.calcularPeriodo(blocos, { 1: 1000, 2: -150 })[2]).toBe(-150);
		expect(calculo.calcularPeriodo(blocos, { 1: 1000, 2: 150 })[2]).toBe(-150);
	});

	test('acumulado e % sobre a receita líquida (pelo nome, sem base marcada)', () => {
		const { base, linhas } = calculo.montarLinhas(blocos, ['2025-05', '2025-06'], { '2025-05': { 1: 1000, 2: 0, 4: 500 }, '2025-06': { 1: 3000, 2: 0, 4: 1000 } });
		expect(base).toBe(3);
		const lucro = linhas.find((l) => l.ordem === 5);
		expect(lucro.valores).toEqual({ '2025-05': 500, '2025-06': 2000 });
		expect(lucro.acumulado).toBe(2500);
		expect(lucro.percentuais).toEqual({ '2025-05': 50, '2025-06': 66.67 });
		expect(lucro.percentual_acumulado).toBe(62.5);
	});

	test('bloco marcado como base do % tem prioridade', () => {
		expect(calculo.blocoBase([{ ordem: 1, nome: 'Receita líquida' }, { ordem: 2, nome: 'X', base_percentual: true }])).toBe(2);
	});

	test('conta e subconta escolhidas no mesmo bloco não contam duas vezes', () => {
		const planos = [
			{ CODIGO: 10, COD_CONTABIL: '01' }, { CODIGO: 11, COD_CONTABIL: '01.01' }, { CODIGO: 12, COD_CONTABIL: '01.01.001' },
			{ CODIGO: 13, COD_CONTABIL: '01.02' }, { CODIGO: 20, COD_CONTABIL: '010' },
		];
		expect(calculo.planosDoBloco([11, 12], planos).sort()).toEqual([11, 12]);
		expect(calculo.planosDoBloco([10], planos).sort()).toEqual([10, 11, 12, 13]);
	});
});

describe('DRE: filtros e regime', () => {
	test('período de/até mês a mês, formato antigo mes/ano e limite de meses', () => {
		expect(calculo.lerFiltros({ de: '2025-11', ate: '2026-02' }).periodos).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
		expect(calculo.lerFiltros({ mes: '6', ano: '2025' }).periodos).toEqual(['2025-06']);
		expect(() => calculo.lerFiltros({ de: '2020-01', ate: '2025-01' })).toThrow(/até 24 meses/);
		expect(() => calculo.lerFiltros({})).toThrow(calculo.ErroDre);
	});

	test('regime de pagamento só com títulos pagos; regime padrão da empresa', () => {
		expect(calculo.lerFiltros({ de: '2025-06', regime: 'pagamento', situacao: 'abertos' }).situacao).toBe('pagos');
		expect(calculo.lerFiltros({ de: '2025-06', competencia_pagamento: 'S' }).regime).toBe('pagamento');
		expect(calculo.lerFiltros({ de: '2025-06' }, { regimePadrao: 'vencimento' }).regime).toBe('vencimento');
		expect(() => calculo.lerFiltros({ de: '2025-06', regime: 'qualquer' })).toThrow(/Regime inválido/);
	});

	test('vários centros de custo e transações filial:código', () => {
		const f = calculo.lerFiltros({ de: '2025-06', centro_custo: '3,4,x,3', transacoes: '1:2, 2:6,lixo' });
		expect(f.centrosCusto).toEqual([3, 4]);
		expect(f.transacoes).toEqual([{ filial: 1, codigo: 2 }, { filial: 2, codigo: 6 }]);
	});

	test('SQL dos títulos: valor pago no regime de caixa, vencimento, situação e empresas', () => {
		const base = calculo.lerFiltros({ de: '2025-06', regime: 'pagamento' });
		const caixa = dre.sqlSomaTitulos('ct_pagar', 'PAGAR_ID', base, [1, 3]);
		expect(caixa).toMatch(/SUM\(P\.VALOR_PAGO\)/);
		expect(caixa).toMatch(/P\.VALOR_PAGO \/ P\.VALOR/);
		expect(caixa).toMatch(/P\.DATA_PGTO BETWEEN :inicio AND :fim/);
		expect(caixa).toMatch(/P\.FILIAL \+ 0 IN \(:filiais\)/);
		expect(caixa).toMatch(/VALOR_PAGO > 0 AND P\.DATA_PGTO > '1900-01-01'/);

		const venc = dre.sqlSomaTitulos('ct_receb', 'RECEBER_ID', calculo.lerFiltros({ de: '2025-06', regime: 'vencimento', situacao: 'abertos', centro_custo: '2,5' }), null);
		expect(venc).toMatch(/P\.VENCIMENTO BETWEEN :inicio AND :fim/);
		expect(venc).toMatch(/SUM\(P\.VALOR\)/);
		expect(venc).toMatch(/NOT \(P\.VALOR_PAGO > 0/);
		expect(venc).toMatch(/P\.DEPART IN \(:centrosCusto\)/);
		expect(venc).toMatch(/ra\.CENTROCUSTO_ID IN \(:centrosCusto\)/);
		expect(venc).not.toMatch(/:filiais/);

		const comp = dre.sqlSomaTitulos('ct_receb', 'RECEBER_ID', calculo.lerFiltros({ de: '2024-12', ate: '2025-01' }), null);
		expect(comp).toMatch(/P\.COMPETENCIA IN \(:competencias\)/);
		expect(comp).toMatch(/CONCAT\(SUBSTRING\(P\.COMPETENCIA, 4, 4\), '-', LEFT\(P\.COMPETENCIA, 2\)\)/);
	});
});

describe('DRE: CMV como o desktop', () => {
	test('itens de produto, lado de saída, fator da unidade, data de saída, transação por filial e código', () => {
		const sql = cmv.sqlCmv({ transacoes: [{ filial: 1, codigo: 2 }, { filial: 2, codigo: 6 }], filiaisLista: [1, 2], descontarDevolucoes: true });
		expect(sql).toMatch(/MP\.TIPO = 'F'/);
		expect(sql).toMatch(/IF\(MP\.ENT_SAI = 'X', T\.ENT_SAI, MP\.ENT_SAI\) = 'S'/);
		expect(sql).toMatch(/MP\.QUANTIDADE \/ IFNULL\(NULLIF\(\(SELECT MAX\(UP\.FATOR_QTDE\)/);
		expect(sql).toMatch(/UP\.PADR_ENT = 'S'/);
		expect(sql).toMatch(/CN\.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim/);
		expect(sql).toMatch(/\(CN\.FILIAL, CN\.TRANSACAO\) IN \(\(1, 2\), \(2, 6\)\)/);
		expect(sql).toMatch(/T\.CODIGO = CN\.TRANSACAO AND T\.FILIAL = CN\.FILIAL/);
		expect(sql).toMatch(/IFNULL\(CN\.CANCELADA, 'N'\) <> 'S'/);
		expect(sql).toMatch(/T\.TIPO = 'D' AND IF\(MP\.ENT_SAI = 'X', T\.ENT_SAI, MP\.ENT_SAI\) = 'E'/);
		expect(sql).toMatch(/CN\.FILIAL IN \(1,2\)/);
		expect(sql).toMatch(/MP\.ULT_CUSTO/);
		expect(sql).not.toMatch(/CENTRO_CUSTO/);
	});

	test('sem devoluções e sem filtro de empresa (supervisor)', () => {
		const sql = cmv.sqlCmv({ transacoes: [], filiaisLista: null, descontarDevolucoes: false });
		expect(sql).toMatch(/\(1 = 0\)/);
		expect(sql).toMatch(/IN \(\(-1, -1\)\)/);
		expect(sql).not.toMatch(/CN\.FILIAL IN/);
	});
});

describe('DRE: só transações com "Gerar BI" e as variáveis faturamento e frete', () => {
	const bancoPrincipal = require('../../databases/sq_principal');

	test('a venda exige GERAR_BI; faturamento (total − desconto) e frete do item, das mesmas linhas, com as devoluções', () => {
		const sql = cmv.sqlCmv({ transacoes: [{ filial: 1, codigo: 2 }], filiaisLista: [1], descontarDevolucoes: true });
		expect(sql).toMatch(/\(CN\.FILIAL, CN\.TRANSACAO\) IN \(\(1, 2\)\) AND T\.GERAR_BI = 'S'/);
		expect(sql).toMatch(/MP\.TOTAL - IFNULL\(MP\.VALOR_DESCONTO, 0\), 0\)\) AS VENDAS_FATURAMENTO/);
		expect(sql).toMatch(/AS DEVOLUCOES_FATURAMENTO/);
		expect(sql).toMatch(/IFNULL\(MP\.FRETE, 0\), 0\)\) AS VENDAS_FRETE/);
		expect(sql).toMatch(/AS DEVOLUCOES_FRETE/);
		// devolução de venda continua pela transação de devolução (com ou sem a marca), como nos painéis de BI
		expect(sql).toMatch(/T\.TIPO = 'D' AND IF\(MP\.ENT_SAI = 'X', T\.ENT_SAI, MP\.ENT_SAI\) = 'E'/);
	});

	test('a lista padrão de transações são as de saída com "Gerar BI" (inclusive inativas)', async () => {
		bancoPrincipal.query.mockResolvedValueOnce([{ filial: 1, codigo: 2, nome: 'Venda' }]);
		await cmv.transacoesDeVenda([1]);
		const sql = bancoPrincipal.query.mock.calls[bancoPrincipal.query.mock.calls.length - 1][0];
		expect(sql).toMatch(/GERAR_BI = 'S' AND ENT_SAI = 'S'/);
		expect(sql).not.toMatch(/ATIVA = 'S'/);
		expect(sql).toMatch(/FILIAL IN \(1\)/);
	});

	test('calcular devolve CMV, faturamento e frete por mês, líquidos das devoluções, e os totais', async () => {
		jest.spyOn(filiais, 'permitidas').mockResolvedValue(null);
		bancoPrincipal.query
			.mockResolvedValueOnce([{ filial: 1, codigo: 2, nome: 'Venda' }])
			.mockResolvedValueOnce([
				{ PERIODO: '2026-10', VENDAS_MEDIO: '60', VENDAS_ULTIMO: '70', DEVOLUCOES_MEDIO: '6', DEVOLUCOES_ULTIMO: '7', VENDAS_FATURAMENTO: '100.10',
					DEVOLUCOES_FATURAMENTO: '10.05', VENDAS_FRETE: '12.30', DEVOLUCOES_FRETE: '1.20', NOTAS: 3, ITENS: 4, NOTAS_DEVOLUCAO: 1 },
				{ PERIODO: '2026-11', VENDAS_MEDIO: '30', DEVOLUCOES_MEDIO: '0', VENDAS_FATURAMENTO: '50', DEVOLUCOES_FATURAMENTO: '0', VENDAS_FRETE: '5', DEVOLUCOES_FRETE: '0', NOTAS: 1, ITENS: 1, NOTAS_DEVOLUCAO: 0 },
			])
			// serviços: somam só no faturamento
			.mockResolvedValueOnce([{ PERIODO: '2026-10', VENDAS_SERVICOS: '200.20', DEVOLUCOES_SERVICOS: '20.10' }]);
		const r = await cmv.calcular({}, calculo.lerFiltros({ de: '2026-10', ate: '2026-11' }));
		expect(r.periodos['2026-10']).toMatchObject({ valor: 54, faturamento: 270.15, faturamento_produtos: 90.05, faturamento_servicos: 180.1, faturamento_vendas: 300.3, faturamento_devolucoes: 30.15, frete: 11.1 });
		expect(r.periodos['2026-11']).toMatchObject({ valor: 30, faturamento: 50, faturamento_servicos: 0, frete: 5 });
		expect(r.totais).toEqual({ cmv: 84, faturamento: 320.15, faturamento_produtos: 140.05, faturamento_servicos: 180.1, frete: 16.1 });
		expect(r.total).toBe(84);
	});

	test('mês só com serviços também entra no faturamento (sem CMV nem frete)', async () => {
		jest.spyOn(filiais, 'permitidas').mockResolvedValue(null);
		bancoPrincipal.query
			.mockResolvedValueOnce([{ filial: 1, codigo: 2, nome: 'Venda' }])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ PERIODO: '2026-10', VENDAS_SERVICOS: '500', DEVOLUCOES_SERVICOS: '0' }]);
		const r = await cmv.calcular({}, calculo.lerFiltros({ de: '2026-10', ate: '2026-10' }));
		expect(r.totais).toEqual({ cmv: 0, faturamento: 500, faturamento_produtos: 0, faturamento_servicos: 500, frete: 0 });
	});

	test('SQL dos serviços: itens não cancelados, lado da transação e as mesmas regras de venda, devolução, data e empresa', () => {
		const sql = cmv.sqlServicos({ transacoes: [{ filial: 1, codigo: 2 }], filiaisLista: [1], descontarDevolucoes: true });
		expect(sql).toMatch(/JOIN mvto_servicos MS ON MS\.CHAVE_MVTO = CN\.CODIGO/);
		expect(sql).toMatch(/MS\.TOTAL - IFNULL\(MS\.VALOR_DESCONTO, 0\), 0\)\) AS VENDAS_SERVICOS/);
		expect(sql).toMatch(/IN \(\(1, 2\)\) AND T\.GERAR_BI = 'S' AND T\.ENT_SAI = 'S'/);
		expect(sql).toMatch(/T\.TIPO = 'D' AND T\.ENT_SAI = 'E'/);
		expect(sql).toMatch(/IFNULL\(CN\.CANCELADA, 'N'\) <> 'S'/);
		expect(sql).toMatch(/IFNULL\(MS\.CANCELADA, 'N'\) <> 'S'/);
		expect(sql).toMatch(/CN\.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim/);
		expect(sql).toMatch(/CN\.FILIAL IN \(1\)/);
		const daLista = cmv.sqlServicos({ transacoes: [{ filial: 1, codigo: 5 }], filiaisLista: null, descontarDevolucoes: true, exigirMarca: false, devolucaoPelaOrigem: true });
		expect(daLista).not.toMatch(/T\.GERAR_BI = 'S'/);
		expect(daLista).toMatch(/LEFT JOIN cad_nf NO/);
	});

	test('faturamento e frete são variáveis calculadas pelo sistema, ligadas ao campo do cálculo', () => {
		expect(Object.keys(dre.CALCULADAS).filter((c) => !require('../../services/financeiro/dre_ajustes').ehAjuste(c))).toEqual(['cmv', 'faturamento', 'frete']);
		expect(cmv.CAMPO_DA_VARIAVEL).toEqual({ cmv: 'valor', faturamento: 'faturamento', frete: 'frete' });
	});
});

describe('DRE e dashboard: só empresas liberadas', () => {
	test('empresa escolhida não liberada é recusada; sem escolha, as liberadas', async () => {
		jest.spyOn(filiais, 'liberada').mockResolvedValue(false);
		await expect(cmv.empresasDaApuracao({}, 3)).rejects.toThrow(/não está liberada/);
		jest.spyOn(filiais, 'liberada').mockResolvedValue(true);
		await expect(cmv.empresasDaApuracao({}, 3)).resolves.toEqual([3]);
		jest.spyOn(filiais, 'permitidas').mockResolvedValue([1, 2]);
		await expect(cmv.empresasDaApuracao({}, null)).resolves.toEqual([1, 2]);
	});

	test('dashboard de competência: filial escolhida também é conferida (antes passava direto)', async () => {
		jest.spyOn(filiais, 'liberada').mockResolvedValue(false);
		await expect(Dash.filiaisPermitidas({}, 5)).rejects.toThrow(Dash.ErroAcesso);
		jest.spyOn(filiais, 'permitidas').mockResolvedValue([]);
		await expect(Dash.filiaisPermitidas({}, null)).resolves.toEqual([-1]);
		jest.spyOn(filiais, 'permitidas').mockResolvedValue(null);
		await expect(Dash.filiaisPermitidas({}, null)).resolves.toBeNull();
	});

	test('dashboard: regime de caixa soma o valor pago (título e rateio proporcional)', () => {
		const f = Dash.lerFiltros({ mes: '6', ano: '2025', competencia_pagamento: 'S' });
		const sql = Dash.sqlTitulos('ct_pagar', 'PAGAR_ID', f, null);
		expect(sql).toMatch(/SUM\(P\.VALOR_PAGO\)/);
		expect(sql).toMatch(/P\.VALOR_PAGO \/ P\.VALOR/);
		const competencia = Dash.sqlTitulos('ct_pagar', 'PAGAR_ID', Dash.lerFiltros({ mes: '6', ano: '2025' }), null);
		expect(competencia).toMatch(/SUM\(P\.VALOR\)/);
	});
});

describe('Variáveis de DRE: exclusão tudo ou nada (409)', () => {
	const { impedimentos } = require('../../controllers/financeiro/dre_variavel');

	test('usada em modelo ou com valores digitados impedem; sem vínculo pode sair, mesmo a calculada (desde 26/11/2026)', async () => {
		bancoFinanceiro.query.mockImplementation(async (sql) => {
			if (/FROM dre_modelo_bloco b JOIN dre_modelo m/.test(sql)) return [{ variavel: 2, qtd: 1, nomes: 'DRE mensal' }];
			if (/FROM dre_variavel_valor/.test(sql)) return [{ variavel: 3, qtd: 4 }];
			return [];
		});
		const lista = await impedimentos([
			{ codigo: 1, nome: 'CMV', origem: 'C' },
			{ codigo: 2, nome: 'Depreciação', origem: 'D' },
			{ codigo: 3, nome: 'Pró-labore', origem: 'D' },
			{ codigo: 4, nome: 'Sem uso', origem: 'D' },
		]);
		expect(lista.map((l) => l.codigo)).toEqual([2, 3]);
		expect(lista[0].motivos.join()).toMatch(/usada em 1 modelo\(s\) de DRE: DRE mensal/);
		expect(lista[1].motivos.join()).toMatch(/4 valor\(es\) digitado/);
	});
});

describe('DRE: variável calculada com lista própria de transações', () => {
	const bancoPrincipal = require('../../databases/sq_principal');
	const req = { userId: 1 };

	beforeEach(() => {
		jest.spyOn(filiais, 'permitidas').mockResolvedValue(null);
		bancoPrincipal.query.mockReset();
		bancoFinanceiro.query.mockReset();
	});
	afterEach(() => jest.restoreAllMocks());

	test('lista própria: as transações escolhidas valem sem exigir "Gerar BI"', () => {
		const comMarca = cmv.sqlCmv({ transacoes: [{ filial: 1, codigo: 5 }], filiaisLista: null, descontarDevolucoes: true });
		const semMarca = cmv.sqlCmv({ transacoes: [{ filial: 1, codigo: 5 }], filiaisLista: null, descontarDevolucoes: true, exigirMarca: false });
		expect(comMarca).toMatch(/\(1, 5\)\) AND T\.GERAR_BI = 'S'/);
		expect(semMarca).toMatch(/IN \(\(1, 5\)\) AND IF\(MP\.ENT_SAI/);
		expect(semMarca).not.toMatch(/IN \(\(1, 5\)\) AND T\.GERAR_BI/);
	});

	test('lista própria: a devolução só abate quando a nota devolvida é de uma transação da lista', () => {
		const sql = cmv.sqlCmv({ transacoes: [{ filial: 1, codigo: 5 }], filiaisLista: null, descontarDevolucoes: true, exigirMarca: false, devolucaoPelaOrigem: true });
		expect(sql).toMatch(/LEFT JOIN cad_nf NO ON NO\.CODIGO = CN\.NF_DEVOLVIDA AND CN\.NF_DEVOLVIDA > 0/);
		expect(sql).toMatch(/AND \(CN\.FILIAL, CN\.TRANSACAO\) NOT IN \(\(1, 5\)\) AND \(NO\.FILIAL, NO\.TRANSACAO\) IN \(\(1, 5\)\)\)/);
		expect(sql).toMatch(/NOT IN \(\(1, 5\)\) AND NO\.CODIGO IS NULL\), CN\.CODIGO, NULL\)\) AS NOTAS_DEVOLUCAO_SEM_ORIGEM/);
		// Sem lista própria (Gerar BI): as devoluções sem nota de origem e as de venda considerada com "Gerar BI";
		// a de venda que não entra (ex.: venda entre lojas sem a marca) fica de fora (chamado 52519)
		const padrao = cmv.sqlCmv({ transacoes: [{ filial: 1, codigo: 5 }], filiaisLista: null, descontarDevolucoes: true }).replace(/\s+/g, ' ');
		expect(padrao).not.toMatch(/LEFT JOIN cad_nf NO/);
		expect(padrao).toContain("NOT EXISTS (SELECT 1 FROM cad_nf NV JOIN transacoes TV ON TV.CODIGO = NV.TRANSACAO AND TV.FILIAL = NV.FILIAL WHERE IFNULL(CN.NF_DEVOLVIDA, 0) > 0 AND NV.CODIGO = CN.NF_DEVOLVIDA AND NOT ((NV.FILIAL, NV.TRANSACAO) IN ((1, 5)) AND IFNULL(TV.GERAR_BI, 'N') = 'S'))");
		const semDevolucao = cmv.sqlCmv({ transacoes: [{ filial: 1, codigo: 5 }], filiaisLista: null, descontarDevolucoes: false, exigirMarca: false, devolucaoPelaOrigem: true });
		expect(semDevolucao).toMatch(/OR \(1 = 0\) OR \(1 = 0\)\)/);
	});

	test('lista própria vazia não soma nada (nem devoluções) e não usa as transações com "Gerar BI"', async () => {
		const r = await cmv.calcular(req, { periodos: ['2026-01'], empresas: [], filial: null, transacoes: [], custo: 'medio', descontarDevolucoes: true }, { lista: true });
		expect(r.totais).toEqual({ cmv: 0, faturamento: 0, faturamento_produtos: 0, faturamento_servicos: 0, frete: 0 });
		expect(bancoPrincipal.query).not.toHaveBeenCalled();
	});

	test('opções da lista: saídas de venda, prestação, devolução (de compra) e outra e a devolução de venda (entrada), com o nome da empresa', async () => {
		await cmv.transacoesParaEscolha([1, 3]);
		const sql = bancoPrincipal.query.mock.calls[0][0];
		expect(sql).toMatch(/\(\(T\.ENT_SAI = 'S' AND T\.TIPO IN \('V', 'P', 'D', 'O'\)\) OR \(T\.ENT_SAI = 'E' AND T\.TIPO = 'D'\)\)/);
		expect(cmv.podeEntrarNaLista({ tipo: 'D', ent_sai: 'E' })).toBe(true);
		expect(cmv.podeEntrarNaLista({ tipo: 'V', ent_sai: 'E' })).toBe(false);
		expect(cmv.podeEntrarNaLista({ tipo: 'O', ent_sai: 'S' })).toBe(true);
		expect(cmv.nomeDoTipo({ tipo: 'D', ent_sai: 'E' })).toBe('Devolução de venda');
		expect(cmv.nomeDoTipo({ tipo: 'D', ent_sai: 'S' })).toBe('Devolução de compra');
		expect(cmv.nomeDoTipo({ tipo: 'V', ent_sai: 'S' })).toBe('Venda');
		expect(sql).toMatch(/T\.FILIAL IN \(1,3\)/);
		expect(sql).not.toMatch(/GERAR_BI = 'S'/);
	});

	test('lista própria com devolução de compra: soma as notas dela (lado de saída) e não a trata como devolução de venda', () => {
		const opcoes = { transacoes: [{ filial: 1, codigo: 3 }], filiaisLista: null, descontarDevolucoes: true, exigirMarca: false, devolucaoPelaOrigem: true };
		const sql = cmv.sqlCmv(opcoes);
		expect(sql).toMatch(/\(CN\.FILIAL, CN\.TRANSACAO\) IN \(\(1, 3\)\) AND \(IF\(MP\.ENT_SAI = 'X', T\.ENT_SAI, MP\.ENT_SAI\) = 'S' OR \(T\.TIPO = 'D' AND IF\(MP\.ENT_SAI = 'X', T\.ENT_SAI, MP\.ENT_SAI\) = 'E'\)\)\), MP\.TOTAL/);
		expect(sql).toMatch(/T\.TIPO = 'D' AND IF\(MP\.ENT_SAI = 'X', T\.ENT_SAI, MP\.ENT_SAI\) = 'E'/);
		expect(cmv.sqlServicos(opcoes)).toMatch(/IN \(\(1, 3\)\) AND \(T\.ENT_SAI = 'S' OR \(T\.TIPO = 'D' AND T\.ENT_SAI = 'E'\)\)/);
	});

	test('lista própria com devolução de venda: soma as notas dela e não as abate de novo pela venda de origem', () => {
		const opcoes = { transacoes: [{ filial: 1, codigo: 5 }, { filial: 1, codigo: 9 }], filiaisLista: null, descontarDevolucoes: true, exigirMarca: false, devolucaoPelaOrigem: true };
		const sql = cmv.sqlCmv(opcoes).replace(/\s+/g, ' ');
		const lado = "IF(MP.ENT_SAI = 'X', T.ENT_SAI, MP.ENT_SAI)";
		const devolucao = `(T.TIPO = 'D' AND ${lado} = 'E')`;
		// Soma (como venda): a nota da transação escolhida, de saída ou de devolução de entrada
		expect(sql).toContain(`SUM(IF(((CN.FILIAL, CN.TRANSACAO) IN ((1, 5), (1, 9)) AND (${lado} = 'S' OR ${devolucao})), MP.TOTAL - IFNULL(MP.VALOR_DESCONTO, 0), 0)) AS VENDAS_FATURAMENTO`);
		// Abatimento pela origem e contagem das sem origem: só as devoluções de transação fora da lista
		expect(sql).toContain(`SUM(IF((${devolucao} AND (CN.FILIAL, CN.TRANSACAO) NOT IN ((1, 5), (1, 9)) AND (NO.FILIAL, NO.TRANSACAO) IN ((1, 5), (1, 9))), MP.TOTAL - IFNULL(MP.VALOR_DESCONTO, 0), 0)) AS DEVOLUCOES_FATURAMENTO`);
		expect(sql).toContain(`(${devolucao} AND (CN.FILIAL, CN.TRANSACAO) NOT IN ((1, 5), (1, 9)) AND NO.CODIGO IS NULL)`);
		// Sem lista própria ("Gerar BI"): só as saídas somam
		const padrao = cmv.sqlCmv({ transacoes: [{ filial: 1, codigo: 9 }], filiaisLista: null, descontarDevolucoes: true });
		expect(padrao).toMatch(/IN \(\(1, 9\)\) AND T\.GERAR_BI = 'S' AND IF\(MP\.ENT_SAI = 'X', T\.ENT_SAI, MP\.ENT_SAI\) = 'S'\)/);
	});

	test('devolução de venda em duas variáveis: conta as notas abatidas numa lista e somadas na outra', async () => {
		bancoPrincipal.query.mockResolvedValue([{ notas: '3' }]);
		const n = await cmv.devolucoesRepetidas({ vendas: [{ filial: 1, codigo: 5 }], devolucoes: [{ filial: 1, codigo: 9 }], filiaisLista: [1], inicio: '2026-01-01', fim: '2026-01-31' });
		expect(n).toBe(3);
		const sql = bancoPrincipal.query.mock.calls[0][0].replace(/\s+/g, ' ');
		expect(sql).toContain("T.TIPO = 'D' AND T.ENT_SAI = 'E' AND (CN.FILIAL, CN.TRANSACAO) IN ((1, 9)) AND (CN.FILIAL, CN.TRANSACAO) NOT IN ((1, 5)) AND (NO.FILIAL, NO.TRANSACAO) IN ((1, 5)) AND CN.FILIAL IN (1)");
		bancoPrincipal.query.mockClear();
		expect(await cmv.devolucoesRepetidas({ vendas: [], devolucoes: [{ filial: 1, codigo: 9 }], filiaisLista: null, inicio: '2026-01-01', fim: '2026-01-31' })).toBe(0);
		expect(bancoPrincipal.query).not.toHaveBeenCalled();
	});

	test('lista só de devolução de compra: não avisa das devoluções de venda sem a nota de origem', async () => {
		const calcular = (outras) => {
			bancoPrincipal.query.mockImplementation(async (sql) => (/COUNT\(\*\) outras/.test(sql) ? [{ outras }]
				: /mvto_servicos MS/.test(sql) ? [] : [{ PERIODO: '2026-01', VENDAS_FATURAMENTO: 100, NOTAS: 1, NOTAS_DEVOLUCAO_SEM_ORIGEM: 6 }]));
			return cmv.calcular(req, { periodos: ['2026-01'], empresas: [], filial: null, transacoes: [{ filial: 1, codigo: 3 }], custo: 'medio', descontarDevolucoes: true }, { lista: true });
		};
		const soCompra = await calcular(0);
		expect(soCompra.totais.faturamento).toBe(100);
		expect(soCompra.devolucoes_sem_origem).toBe(0);
		expect((await calcular(1)).devolucoes_sem_origem).toBe(6);
	});

	test('apuração: variável com lista calcula à parte e a de "Gerar BI" usa o cálculo comum', async () => {
		bancoFinanceiro.query.mockImplementation(async (sql) => {
			if (/FROM .*dre_modelo WHERE CODIGO/.test(sql)) return [{ codigo: 1, nome: 'M', ativo: 'S' }];
			if (/FROM .*dre_modelo_bloco B LEFT JOIN/.test(sql)) return [
				{ codigo: 11, ordem: 1, nome: 'CMV geral', tipo: 'variavel', sinal: '-', variavel_id: 1, variavel_identificador: 'cmv', variavel_nome: 'CMV', variavel_origem: 'C', variavel_calculo: 'cmv', variavel_transacoes_modo: 'B' },
				{ codigo: 12, ordem: 2, nome: 'CMV loja', tipo: 'variavel', sinal: '-', variavel_id: 9, variavel_identificador: 'cmv_loja', variavel_nome: 'CMV loja', variavel_origem: 'C', variavel_calculo: 'cmv', variavel_transacoes_modo: 'L' },
			];
			if (/FROM .*dre_variavel_transacao/.test(sql)) return [{ variavel: 9, filial: 1, codigo: 7 }];
			return [];
		});
		bancoPrincipal.query.mockImplementation(async (sql) => {
			if (/FROM transacoes\s+WHERE GERAR_BI/.test(sql)) return [{ filial: 1, codigo: 5, nome: 'Venda' }];
			if (/FROM cad_nf CN/.test(sql)) {
				const daLista = /IN \(\(1, 7\)\)/.test(sql);
				return [{ PERIODO: '2026-01', VENDAS_MEDIO: daLista ? 30 : 100, DEVOLUCOES_MEDIO: 0, VENDAS_FATURAMENTO: 0, DEVOLUCOES_FATURAMENTO: 0, VENDAS_FRETE: 0, DEVOLUCOES_FRETE: 0 }];
			}
			return [];
		});
		const r = await dre.apurar(req, 1, { de: '2026-01', ate: '2026-01' });
		const valor = (nome) => r.linhas.find((l) => l.nome === nome).brutos['2026-01'];
		expect(valor('CMV geral')).toBe(100);
		expect(valor('CMV loja')).toBe(30);
		expect(r.cmv_listas).toHaveLength(1);
		expect(r.linhas.find((l) => l.nome === 'CMV loja').variavel.lista_propria).toBe(true);
	});
});

describe('DRE: árvore das contas de um bloco', () => {
	const planos = [
		{ CODIGO: 10, COD_CONTABIL: '3', NOME: 'Despesas', ATIVO: 'S' },
		{ CODIGO: 11, COD_CONTABIL: '3.01', NOME: 'Pessoal', ATIVO: 'S' },
		{ CODIGO: 12, COD_CONTABIL: '3.01.001', NOME: 'Salários', ATIVO: 'S' },
		{ CODIGO: 13, COD_CONTABIL: '3.01.002', NOME: 'Férias', ATIVO: 'S' },
		{ CODIGO: 14, COD_CONTABIL: '3.02', NOME: 'Aluguel', ATIVO: 'N' },
		{ CODIGO: 20, COD_CONTABIL: '4', NOME: 'Outra', ATIVO: 'S' },
	];
	const saldos = new Map([
		['2026-01', new Map([[12, -100], [14, -50], [20, 999]])],
		['2026-02', new Map([[12, -120], [11, -5]])],
	]);
	const periodos = ['2026-01', '2026-02'];

	test('monta a hierarquia pelo código contábil, soma as subcontas e tira as subcontas zeradas', () => {
		const arvore = calculo.arvoreDoBloco({ contas: [10], sinal: '+' }, planos, saldos, periodos, { '2026-01': -150, '2026-02': -125 });
		expect(arvore).toHaveLength(1);
		const [raiz] = arvore;
		expect(raiz.valores).toEqual({ '2026-01': -150, '2026-02': -125 });
		expect(raiz.acumulado).toBe(-275);
		expect(raiz.filhos.map((f) => f.cod_contabil)).toEqual(['3.01', '3.02']);
		const pessoal = raiz.filhos[0];
		expect(pessoal.valores).toEqual({ '2026-01': -100, '2026-02': -125 });
		expect(pessoal.filhos.map((f) => f.nome)).toEqual(['Salários']); // Férias sem valor fica de fora
		expect(raiz.filhos[1].ativo).toBe('N');
	});

	test('em bloco "-" com saldo positivo as contas trocam de sinal para somar o valor do bloco', () => {
		const s = new Map([['2026-01', new Map([[12, 80], [13, 20]])]]);
		const [raiz] = calculo.arvoreDoBloco({ contas: [11], sinal: '-' }, planos, s, ['2026-01'], { '2026-01': 100 });
		expect(raiz.valores['2026-01']).toBe(-100);
		expect(raiz.filhos.map((f) => f.valores['2026-01'])).toEqual([-80, -20]);
	});

	test('com "exibir zeradas" aparecem todas as contas, uma vez só quando uma está dentro da outra', () => {
		const arvore = calculo.arvoreDoBloco({ contas: [13, 11], sinal: '+' }, planos, new Map(), ['2026-01'], {}, { exibirZeradas: true });
		expect(arvore.map((n) => n.cod_contabil)).toEqual(['3.01']);
		expect(arvore[0].filhos.map((n) => n.cod_contabil)).toEqual(['3.01.001', '3.01.002']);
	});

	test('por padrão as contas zeradas saem, inclusive as escolhidas no modelo', () => {
		expect(calculo.arvoreDoBloco({ contas: [13, 11], sinal: '+' }, planos, new Map(), ['2026-01'], {})).toEqual([]);
		const s = new Map([['2026-01', new Map([[12, 50], [13, 0]])]]);
		const [raiz] = calculo.arvoreDoBloco({ contas: [11, 14], sinal: '+' }, planos, s, ['2026-01'], {});
		expect(raiz.cod_contabil).toBe('3.01');
		expect(raiz.filhos.map((f) => f.cod_contabil)).toEqual(['3.01.001']);
		expect(calculo.lerFiltros({ mes: '1', ano: '2026' }).exibirZeradas).toBe(false);
		expect(calculo.lerFiltros({ mes: '1', ano: '2026', exibir_zeradas: 'S' }).exibirZeradas).toBe(true);
	});
});
