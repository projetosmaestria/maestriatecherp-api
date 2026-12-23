// Variáveis do DRE calculadas pelos títulos baixados: juros, multas e descontos (services/financeiro/dre_ajustes.js)
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), define: jest.fn(() => ({})) }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), define: jest.fn(() => ({})), transaction: jest.fn() }));

process.env.MULTI_EMPRESA = 'N';

const banco = require('../../databases/sq_financeiro');
const ajustes = require('../../services/financeiro/dre_ajustes');
const calculo = require('../../services/financeiro/dre_calculo');
const dre = require('../../services/financeiro/dre');

const TODOS = ['juros_recebidos', 'multas_recebidas', 'desconto_concedido', 'juros_pagos', 'multas_pagas', 'desconto_recebido'];
const filtros = (q = {}) => calculo.lerFiltros({ de: '2026-10', ate: '2026-11', ...q });

describe('DRE: juros, multas e descontos dos títulos', () => {
	beforeEach(() => banco.query.mockReset());

	test('seis cálculos, com nome e explicação no catálogo do DRE, que cabem na coluna CALCULO', () => {
		expect(Object.keys(ajustes.AJUSTES)).toEqual(TODOS);
		TODOS.forEach((c) => {
			expect(dre.CALCULADAS[c]).toMatch(/regime de caixa fica zerada/);
			expect(dre.NOMES_CALCULADAS[c]).toBeTruthy();
			expect(c.length).toBeLessThanOrEqual(20);
		});
		expect(ajustes.ehAjuste('cmv')).toBe(false);
	});

	test('cada tabela é consultada só quando o modelo usa um cálculo dela', async () => {
		banco.query.mockResolvedValue([{ PERIODO: '2026-10', juros_pagos: '10.50', multas_pagas: '2.00', desconto_recebido: '0' }]);
		const r = await dre.somarAjustes(filtros(), [1], ['juros_pagos']);
		expect(banco.query).toHaveBeenCalledTimes(1);
		const [sql, { replacements }] = banco.query.mock.calls[0];
		expect(sql).toMatch(/FROM ct_pagar P/);
		expect(sql).toMatch(/P\.COMPETENCIA IN \(:competencias\)/);
		expect(sql).toMatch(/P\.VALOR_PAGO > 0/);
		expect(sql).toMatch(/P\.FILIAL \+ 0 IN \(:filiais\)/);
		expect(sql).not.toMatch(/:planos/);
		expect(sql).not.toMatch(/ct_rateio/);
		expect(replacements.filiais).toEqual([1]);
		expect(r['2026-10']).toMatchObject({ juros_pagos: 10.5, multas_pagas: 2 });
	});

	test('com projeto ou centro de custo, o título com rateio entra na proporção das linhas do filtro', async () => {
		banco.query.mockResolvedValue([{ PERIODO: '2026-10', juros_recebidos: '3.333' }, { PERIODO: '2026-10', juros_recebidos: '1.111' }]);
		const r = await dre.somarAjustes(filtros({ projeto: '7' }), null, ['juros_recebidos']);
		const sql = banco.query.mock.calls[0][0];
		expect(sql).toMatch(/UNION ALL/);
		expect(sql).toMatch(/ra\.VALOR, P\.VALOR\) \/ P\.VALOR/);
		expect(sql).toMatch(/P\.ID_PROJETO IN \(:projetos\)/);
		expect(sql).toMatch(/ra\.PROJETO_ID IN \(:projetos\)/);
		expect(r['2026-10'].juros_recebidos).toBe(4.44);
	});

	test('regime de vencimento usa o mês do vencimento', async () => {
		banco.query.mockResolvedValue([]);
		await dre.somarAjustes(filtros({ regime: 'vencimento' }), null, ['desconto_concedido']);
		expect(banco.query.mock.calls[0][0]).toMatch(/P\.VENCIMENTO BETWEEN :inicio AND :fim/);
	});

	test('regime de caixa e títulos em aberto: zeradas, sem consultar o banco', async () => {
		expect(await dre.somarAjustes(filtros({ regime: 'pagamento' }), null, TODOS)).toEqual({});
		expect(await dre.somarAjustes(filtros({ situacao: 'abertos' }), null, TODOS)).toEqual({});
		expect(banco.query).not.toHaveBeenCalled();
		expect(ajustes.motivoZerada(filtros({ regime: 'pagamento' }))).toMatch(/valor pago/);
		expect(ajustes.motivoZerada(filtros())).toBeNull();
	});

	test('multa recebida limitada ao que entrou; multa paga pela diferença quando não foi gravada', () => {
		expect(ajustes.AJUSTES.multas_recebidas.sql).toMatch(/^LEAST\(IFNULL\(P\.VALOR_MULTA, 0\), GREATEST\(P\.VALOR_PAGO/);
		expect(ajustes.AJUSTES.multas_pagas.sql).toMatch(/IF\(P\.VALOR > 0, GREATEST\(P\.VALOR_PAGO - /);
	});

	test('apuração: soma no bloco em competência e avisa quando fica zerada no caixa', async () => {
		const filiais = require('../../utils/filiais_usuario');
		jest.spyOn(filiais, 'permitidas').mockResolvedValue(null);
		require('../../databases/sq_principal').query.mockResolvedValue([]);
		banco.query.mockImplementation(async (sql) => {
			if (/FROM `[^`]*`\.dre_modelo WHERE/.test(sql)) return [{ codigo: 1, nome: 'M', ativo: 'S' }];
			if (/dre_modelo_bloco B LEFT JOIN/.test(sql)) return [{ codigo: 11, ordem: 1, nome: 'Juros', tipo: 'variavel', sinal: '-', variavel_id: 5, variavel_identificador: 'juros_pagos', variavel_nome: 'Juros pagos', variavel_origem: 'C', variavel_ativo: 'S', variavel_calculo: 'juros_pagos', variavel_transacoes_modo: null }];
			if (/FROM ct_pagar P/.test(sql)) return [{ PERIODO: '2026-10', juros_pagos: '25.00', multas_pagas: '0', desconto_recebido: '0' }];
			return [];
		});
		const r = await dre.apurar({ userId: 1 }, 1, { de: '2026-10', ate: '2026-10', regime: 'competencia' });
		expect(r.linhas[0].valores['2026-10']).toBe(-25);
		expect(r.linhas[0].variaveis[0]).toMatchObject({ calculo: 'juros_pagos', editavel: false, valores: { '2026-10': 25 } });
		expect(r.cmv).toBeNull();
		expect(r.avisos).toEqual([]);
		const caixa = await dre.apurar({ userId: 1 }, 1, { de: '2026-10', ate: '2026-10', regime: 'pagamento' });
		expect(caixa.linhas[0].valores['2026-10']).toBeCloseTo(0);
		expect(caixa.avisos.join()).toMatch(/Variáveis zeradas \(Juros pagos\)/);
	});
});
