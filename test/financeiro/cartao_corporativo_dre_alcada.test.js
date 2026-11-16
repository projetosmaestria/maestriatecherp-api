/*
 * Cartões corporativos no DRE da web e na alçada (decisões de 16/11/2026), sem banco:
 *   - DRE, regime de competência: os títulos do cartão (compras, parcelas, encargos, saldo levado e o da fatura) saem da
 *     soma dos títulos e cada item entra pela data dele (compra à vista e parcelada na data da compra; encargo na data
 *     dele; estorno negativo; saldo levado não entra) — sem contar duas vezes; pagamento e vencimento não mudam;
 *   - alçada: cartão "aprovação a cada título" (T) mantém as compras na fila; "aprovação pela fatura" (F) tira as compras
 *     (lançadas, trazidas da nota ou na montagem da cadeia) e só o título da fatura é aprovado; mudar o modo reavalia.
 * Rodar: npx jest test/financeiro/cartao_corporativo_dre_alcada.test.js
 */
const estadoEmpresa = {};
jest.mock('../../utils/banco_empresa', () => ({
	prefixo: () => 'dp', banco: (s) => `dp_${s}`, config: () => '0',
	porEmpresa: (criar) => () => { if (!estadoEmpresa.v) estadoEmpresa.v = criar(); return estadoEmpresa.v; },
	multiEmpresa: () => false,
}));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), comTravaCodBaixa: (trabalho) => trabalho(),
		agora: () => ({ data: '2026-11-16', hora: '10:00:00' }), __falso: falso,
	};
});

const financeiro = require('../../databases/sq_financeiro');
const dre = require('../../services/financeiro/dre');
const calculo = require('../../services/financeiro/dre_calculo');
const b = require('../../services/financeiro/baixa/banco');
const motor = require('../../services/financeiro/alcada/motor');
const servico = require('../../services/financeiro/cartao_corporativo');

const falso = b.__falso;

describe('DRE: compras do cartão pela data da compra (competência)', () => {
	test('competência tira os títulos do cartão da soma dos títulos; pagamento e vencimento não', () => {
		const comp = dre.sqlSomaTitulos('ct_pagar', 'PAGAR_ID', calculo.lerFiltros({ de: '2026-10' }), null, { cartao: true });
		expect(comp.match(/NOT EXISTS \(SELECT 1 FROM cartao_fatura_item cx WHERE cx\.TITULO_ID = P\.CODIGO\)/g)).toHaveLength(2); // sem e com rateio
		expect(comp.match(/NOT EXISTS \(SELECT 1 FROM cartao_fatura fx WHERE fx\.TITULO_ID = P\.CODIGO\)/g)).toHaveLength(2);
		for (const regime of ['pagamento', 'vencimento']) {
			expect(dre.sqlSomaTitulos('ct_pagar', 'PAGAR_ID', calculo.lerFiltros({ de: '2026-10', regime }), null, { cartao: true })).not.toMatch(/cartao_fatura/);
		}
		expect(dre.sqlSomaTitulos('ct_receb', 'RECEBER_ID', calculo.lerFiltros({ de: '2026-10' }), null, { cartao: true })).not.toMatch(/cartao_fatura/);
	});

	test('itens do cartão: período pela data do item, sem o saldo levado, pelo plano do título ou do rateio, com as empresas', () => {
		const sql = dre.sqlSomaCartao(calculo.lerFiltros({ de: '2026-10', situacao: 'pagos', projeto: '4', centro_custo: '2' }), [1]);
		expect(sql.match(/DATE_FORMAT\(i\.DATA, '%Y-%m'\) AS PERIODO/g)).toHaveLength(2);
		expect(sql.match(/i\.TIPO <> 'saldo'/g)).toHaveLength(2);
		expect(sql.match(/i\.DATA BETWEEN :inicio AND :fim/g)).toHaveLength(2);
		expect(sql).toMatch(/COALESCE\(P\.CENTRO_CUSTO, i\.PLANO_ID\) IN \(:planos\)/);
		expect(sql).toMatch(/ra\.PLANO_ID IN \(:planos\)/);
		expect(sql).toMatch(/cc\.FILIAL \+ 0 IN \(:filiais\)/);
		expect(sql).toMatch(/IFNULL\(P\.ID_PROJETO, 0\) IN \(:projetos\)/);
		expect(sql).toMatch(/ra\.CENTROCUSTO_ID IN \(:centrosCusto\)/);
		expect(sql).toMatch(/f\.SITUACAO = 'F' AND \(f\.TITULO_ID IS NULL OR/); // pagos: fatura fechada e paga
	});

	test('soma: compra à vista e parcelada no mês da compra, encargo no mês dele, estorno abate e nada em dobro', async () => {
		financeiro.query.mockImplementation(async (sql) => {
			if (/information_schema/.test(sql)) return [{ qtd: 3 }];
			if (/FROM cartao_fatura_item i JOIN cartao_fatura f|FROM ct_rateio ra\s+JOIN cartao_fatura_item/.test(sql)) {
				// O banco agrupa por mês da data do item: à vista 100 + parcelada 3 x 50 em outubro; juros 12 e estorno −10 em novembro
				return [{ PERIODO: '2026-10', PLANO: 29, VALOR: 250 }, { PERIODO: '2026-11', PLANO: 37, VALOR: 12 }, { PERIODO: '2026-11', PLANO: 29, VALOR: -10 }];
			}
			if (/FROM ct_pagar P/.test(sql) && /NOT EXISTS \(SELECT 1 FROM cartao_fatura_item cx/.test(sql)) return [{ PERIODO: '2026-10', PLANO: 29, VALOR: 40 }];
			return [];
		});
		const s = await dre.somarTitulos(calculo.lerFiltros({ de: '2026-10', ate: '2026-11' }), null, [29, 37]);
		expect(s.get('2026-10').get(29)).toBe(-290); // 40 de outro título + 250 do cartão
		expect(s.get('2026-11').get(37)).toBe(-12);
		expect(s.get('2026-11').get(29)).toBe(10);
		financeiro.query.mockImplementation(async () => []);
	});

	test('banco sem as tabelas do cartão: soma como antes', async () => {
		const sqls = [];
		financeiro.query.mockImplementation(async (sql) => { sqls.push(sql); return /information_schema/.test(sql) ? [{ qtd: 0 }] : []; });
		// Módulo novo (sem a resposta guardada do teste anterior), sem trocar os módulos dos outros testes
		let dre2;
		jest.isolateModules(() => { dre2 = require('../../services/financeiro/dre'); });
		await dre2.somarTitulos(calculo.lerFiltros({ de: '2026-10' }), null, [29]);
		expect(sqls.some((s) => /cartao_fatura/.test(s) && !/information_schema/.test(s))).toBe(false);
	});
});

describe('alçada: aprovação a cada título (T) ou pela fatura (F)', () => {
	const aprovacao = { pagar_id: 61, filial: 1, situacao: 'A', reabrir: 'S', ciclo: 0 };
	const tituloCompra = { codigo: 61, filial: 1, documento: 'CC5', fornecedor: 24, valor: 287.6, valor_pago: 0, plano: 29, centro_custo: 0, projeto: 0, agrup_destino: 0, liberado: 'N', dados_bancarios: '' };
	function cenario({ pelaFatura }) {
		falso.limpar();
		falso.quando(/FROM fin\.aprovacao_titulo WHERE PAGAR_ID = :c/, [{ ...aprovacao }]);
		falso.quando(/FROM fin\.ct_pagar p LEFT JOIN pub\.cad_forn f/, [{ ...tituloCompra }]);
		falso.quando(/cc\.APROVACAO_ALCADA = 'F'/, pelaFatura ? [{ sim: 1 }] : []);
		falso.quando(/SELECT PAGAR_ID AS p, CICLO AS ciclo FROM fin\.aprovacao_titulo WHERE PAGAR_ID IN/, [{ p: 61, ciclo: 0 }]);
	}

	test('pela fatura: a montagem da cadeia tira a compra da fila (X), sem etapas e com a trilha', async () => {
		cenario({ pelaFatura: true });
		await motor.montarCadeia(61, 'T');
		const fora = falso.gravados(/UPDATE fin\.aprovacao_titulo SET SITUACAO = 'X'/);
		expect(fora).toHaveLength(1);
		expect(fora[0].repl.ids).toEqual([61]);
		expect(falso.gravados(/INSERT INTO fin\.aprovacao_etapa/)).toHaveLength(0);
		expect(falso.gravados(/INSERT INTO fin\.aprovacao_trilha/)[0].repl).toMatchObject({ PAGAR_ID: 61, ACAO: 'FORA' });
		expect(falso.gravados(/SET REABRIR = 'N' WHERE PAGAR_ID = :p/)).toHaveLength(1);
	});

	test('a cada título: a compra segue para a cadeia normal (nada de "fora")', async () => {
		cenario({ pelaFatura: false });
		await motor.montarCadeia(61, 'T');
		expect(falso.gravados(/SET SITUACAO = 'X'/)).toHaveLength(0);
		expect(falso.gravados(/UPDATE fin\.aprovacao_titulo SET SITUACAO = 'A', REABRIR = 'N', CICLO = :c/)).toHaveLength(1);
	});

	test('base sem a coluna ou sem as tabelas do cartão: título fica na alçada como antes', async () => {
		falso.limpar();
		falso.quando(/cc\.APROVACAO_ALCADA = 'F'/, () => { throw new Error("Unknown column 'cc.APROVACAO_ALCADA' in 'where clause'"); });
		expect(await motor.foraPeloCartao(61, 'T')).toBe(false);
		falso.quando(/cc\.APROVACAO_ALCADA = 'F'/, () => { throw new Error("Table 'fin.cartao_corporativo' doesn't exist"); });
		expect(await motor.foraPeloCartao(61, 'T')).toBe(false);
	});

	const cartao = (modo) => ({ id: 1, filial: 1, descricao: 'Visa', emissor: 90, final: '1', limite: 0, dia_fechamento: 3, dia_vencimento: 10, tipo_pagamento: 8, limite_acao: 'A', aprovacao_alcada: modo, data_inicio: '2026-01-01', ativo: 'S' });
	function cenarioCompra(modo) {
		falso.limpar();
		falso.quando(/FROM fin\.cartao_corporativo c WHERE c\.ID = :id/, [cartao(modo)]);
		falso.quando(/FROM (pub\.cad_forn|pri\.plano_financeiro)/, [{ x: 1 }]);
		falso.quando(/AS abertas,/, [{ abertas: 0, fechadas: 0 }]);
		falso.quando(/f\.CARTAO_ID = :c AND f\.COMPETENCIA = :comp FOR UPDATE/, (r) => [{ id: 100, competencia: r.comp, vencimento: `${r.comp}-10`, situacao_gravada: 'A' }]);
	}

	test.each([['F', 1], ['T', 0]])('lançar compra em cartão %s: retira da alçada %i vez', async (modo, vezes) => {
		cenarioCompra(modo);
		const retirar = jest.spyOn(motor, 'retirarPeloCartao').mockResolvedValue(2);
		await servico.compras.lancar({ cartao: 1, data: '2026-11-20', valor: 100, parcelas: 2, descricao: 'X', plano: 26 });
		expect(retirar).toHaveBeenCalledTimes(vezes);
		if (vezes) expect(retirar.mock.calls[0][0]).toHaveLength(2); // os dois títulos das parcelas
		retirar.mockRestore();
	});

	test('nota com o tipo do cartão pela fatura: os títulos trazidos saem da alçada', async () => {
		cenarioCompra('F');
		falso.quando(/JOIN fin\.cartao_corporativo cc ON cc\.TIPO_PAGAMENTO_ID = p\.TIPO_PAGAMENTO/, [{ titulo: 70, valor: 10, nota: 0, cartao: 1, lancamento: '2026-11-15' }]);
		falso.quando(/SELECT p\.CODIGO AS titulo FROM fin\.ct_pagar p LEFT JOIN fin\.cartao_fatura_item i/, [{ titulo: 70 }]);
		const retirar = jest.spyOn(motor, 'retirarPeloCartao').mockResolvedValue(1);
		await servico.compras.capturar();
		expect(retirar).toHaveBeenCalledWith([70], 'T');
		retirar.mockRestore();
	});

	test('mudar o modo do cartão reavalia os itens em aberto na alçada', async () => {
		falso.limpar();
		const antes = { ...cartao('T'), conta: 0, plano_compras: 0, centro_custo: 0, comprovante_obrigatorio: 'N', observacao: '' };
		falso.quando(/FROM fin\.cartao_corporativo c WHERE c\.ID = :id/, [antes]);
		falso.quando(/FROM (pub\.cad_forn|pri\.empresas)/, [{ x: 1 }]);
		const reavaliar = jest.spyOn(motor, 'reavaliarCartao').mockResolvedValue(3);
		await servico.cartoes.alterar(1, { filial: 1, descricao: 'Visa', emissor: 90, dia_fechamento: 3, dia_vencimento: 10, aprovacao_alcada: 'F' });
		expect(falso.gravados(/UPDATE fin\.cartao_corporativo SET/)[0].repl.aprovacao).toBe('F');
		expect(reavaliar).toHaveBeenCalledWith(1, 'T');
		reavaliar.mockClear();
		await servico.cartoes.alterar(1, { filial: 1, descricao: 'Visa', emissor: 90, dia_fechamento: 3, dia_vencimento: 10, aprovacao_alcada: 'T' });
		expect(reavaliar).not.toHaveBeenCalled();
		reavaliar.mockRestore();
	});
});
