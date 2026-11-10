/*
 * Desconto de duplicatas (services/financeiro/desconto_duplicata), sem banco: juros por título e % mensal, totais,
 * validação da gravação, efetuar (créditos dos títulos e pagamentos dos encargos já pagos, sem conciliar) e estornar
 * (recusa com cancelamento ou lançamento conciliado). Banco falso: test/financeiro/banco_falso.js.
 * Rodar: npx jest test/financeiro/desconto_duplicata
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), comTravaCodBaixa: (trabalho) => trabalho(), proximoCodigoBaixa: async () => 777, agora: () => ({ data: '2026-11-10', hora: '10:00:00' }), __falso: falso,
	};
});
jest.mock('../../databases/sq_principal', () => ({ transaction: async () => ({ commit: async () => {} }), query: async () => [{ ok: 1 }] }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste' }));

const b = require('../../services/financeiro/baixa/banco');
const calc = require('../../services/financeiro/desconto_duplicata/calculo');
const gravacao = require('../../services/financeiro/desconto_duplicata/gravacao');
const efetivacao = require('../../services/financeiro/desconto_duplicata/efetivacao');

const falso = b.__falso;
beforeEach(() => falso.limpar());

describe('cálculos', () => {
	test('juros pelo % mensal: % ÷ 30 × dias entre o desconto e o vencimento', () => {
		expect(calc.dias('2026-12-10', '2026-11-10')).toBe(30);
		expect(calc.jurosPeloMensal({ valor: 1000, vencimento: '2026-12-10' }, 3, '2026-11-10')).toEqual({ percentual: 3, juros: 30 });
		expect(calc.jurosPeloMensal({ valor: 1000, vencimento: '2026-11-25' }, 3, '2026-11-10')).toEqual({ percentual: 1.5, juros: 15 });
	});
	test('juros nunca passa do valor do título', () => {
		expect(calc.limitarJuros(100, 150)).toBe(100);
		expect(calc.limitarJuros(100, -5)).toBe(0);
	});
	test('% mensal equivalente e totais (dinheiro = duplicatas − encargos)', () => {
		const titulos = [{ valor: 1000, vencimento: '2026-12-10', valor_juros: 30 }, { valor: 500, vencimento: '2026-11-25', valor_juros: 7.5 }];
		expect(calc.percMensalEquivalente(titulos, 37.5, '2026-11-10')).toBe(3);
		expect(calc.totais(titulos, { iof: 5, contrato: 10, documento: 2.5 }, '2026-11-10')).toMatchObject({ duplicatas: 1500, juros: 37.5, encargos: 55, dinheiro: 1445, prazo_medio: 22.5 });
	});
});

describe('validação da gravação', () => {
	const corpo = (extra = {}) => ({
		data_desconto: '2026-11-10', conta: 3, filial: 1, fornecedor: 9, historico: 'Borderô 1', valor_iof: 5, plano_dinheiro: 10, plano_juros: 11, plano_iof: 12,
		titulos: [{ codigo: 50, valor_juros: 30 }], ...extra,
	});
	beforeEach(() => {
		falso.quando(/FROM fin\.ct_receb R WHERE R\.CODIGO IN/, [{ codigo: 50, documento: 'NF 1/1', valor: 1000, vencimento: '2026-12-10', filial: 1, valor_pago: 0, agrup_destino: 0, data_desconto: null, outro_desconto: null, deste: 0 }]);
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO/, [{ codigo: 3, tipo: 'B', filial: 1 }]);
		falso.quando(/FROM pri\.empresas/, [{ FILIAL: 1 }]);
		falso.quando(/FROM pub\.cad_forn/, [{ CODIGO: 9 }]);
		falso.quando(/FROM pri\.plano_financeiro/, [{ CODIGO: 1 }]);
	});
	test('pedido completo: juros = soma dos títulos e dinheiro calculado', async () => {
		const d = await gravacao.validar(corpo());
		expect(d.totais).toMatchObject({ duplicatas: 1000, juros: 30, iof: 5, dinheiro: 965 });
	});
	test('lista todos os problemas: sem histórico, conta caixa, plano do IOF, fornecedor com encargos', async () => {
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO/, [{ codigo: 3, tipo: 'C', filial: 1 }]);
		await expect(gravacao.validar(corpo({ historico: '', plano_iof: 0, fornecedor: 0 }))).rejects.toMatchObject({
			status: 422, detalhes: { erros: expect.arrayContaining([expect.stringMatching(/histórico/), expect.stringMatching(/tipo caixa/), expect.stringMatching(/plano financeiro do IOF/), expect.stringMatching(/fornecedor/)]) },
		});
	});
	test('título baixado, em outro desconto ou vencendo antes do desconto não entra', async () => {
		falso.quando(/FROM fin\.ct_receb R WHERE R\.CODIGO IN/, [
			{ codigo: 50, documento: 'A', valor: 100, vencimento: '2026-12-10', filial: 1, valor_pago: 100, agrup_destino: 0, deste: 0 },
			{ codigo: 51, documento: 'B', valor: 100, vencimento: '2026-12-10', filial: 1, valor_pago: 0, agrup_destino: 0, outro_desconto: 7, deste: 0 },
			{ codigo: 52, documento: 'C', valor: 100, vencimento: '2026-11-05', filial: 1, valor_pago: 0, agrup_destino: 0, deste: 0 },
		]);
		const e = await gravacao.validar(corpo({ titulos: [{ codigo: 50 }, { codigo: 51 }, { codigo: 52 }] })).catch((x) => x);
		expect(e.detalhes.erros.join(' ')).toMatch(/50.*baixado.*51.*desconto 7.*52.*vence antes/);
	});
	test('encargos maiores que as duplicatas: dinheiro precisa ser positivo', async () => {
		await expect(gravacao.validar(corpo({ valor_iof: 2000 }))).rejects.toMatchObject({ detalhes: { erros: expect.arrayContaining([expect.stringMatching(/dinheiro precisa ser maior/)]) } });
	});
});

describe('efetuar e estornar', () => {
	const desconto = (extra = {}) => ({
		codigo: 7, situacao: 'A', filial: 1, conta: 3, plano_dinheiro: 10, plano_juros: 11, plano_iof: 12, plano_contrato: 0, plano_documento: 0, centro_juros: 0,
		centro_iof: 0, centro: 4, fornecedor: 9, historico: 'Borderô', iof: 5, contrato: 0, documento: 0, dinheiro: 965, pgto_juros: 0, pgto_iof: 0, pgto_contrato: 0,
		pgto_documento: 0, data_desconto: '2026-11-10', data_cadastro: '2026-11-10', ...extra,
	});
	test('efetuar: crédito por título, juros e IOF como títulos a pagar já pagos sem conciliar, desconto D', async () => {
		falso.quando(/FROM fin\.desc_duplic WHERE CODIGO/, [desconto()]);
		falso.quando(/FROM fin\.sai_duplic S LEFT JOIN fin\.ct_receb R/, [{ codigo: 50, juros: 20, documento: 'A', valor: 600, valor_pago: 0, agrup_destino: 0 }, { codigo: 51, juros: 10, documento: 'B', valor: 400, valor_pago: 0, agrup_destino: 0 }]);
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :c/, [{ tipo: 'B' }]);
		falso.quando(/REC_PADRAO_DESC/, [{ tipo: 5 }]);
		const r = await efetivacao.efetuar(7);
		expect(r.juros).toBe(30);
		const creditos = falso.gravados(/INSERT INTO fin\.mv_conta/).filter((g) => g.repl.tipo === 'C');
		expect(creditos.map((g) => g.repl.valor)).toEqual([600, 400]);
		expect(creditos[0].repl).toMatchObject({ conta: 3, plano: 10, centro: 4, conciliado: 'N' });
		const pagar = falso.gravados(/INSERT INTO fin\.ct_pagar/);
		expect(pagar.map((g) => g.repl.valor)).toEqual([30, 5]);
		expect(pagar[0].repl).toMatchObject({ valorPago: 30, fornecedor: 9, tipoPagamento: 5, documento: '7' });
		const debitos = falso.gravados(/INSERT INTO fin\.mv_conta/).filter((g) => g.repl.tipo === 'D');
		expect(debitos.every((g) => g.repl.conciliado === 'N')).toBe(true);
		expect(falso.gravados(/SET DATA_EFETIVACAO = :dia, SITUACAO = 'D'/)[0].repl).toMatchObject({ dia: '2026-11-10' });
	});
	test('efetuar recusa título já baixado (409, sem gravar)', async () => {
		falso.quando(/FROM fin\.desc_duplic WHERE CODIGO/, [desconto()]);
		falso.quando(/FROM fin\.sai_duplic S LEFT JOIN fin\.ct_receb R/, [{ codigo: 50, juros: 0, documento: 'A', valor: 600, valor_pago: 600, agrup_destino: 0 }]);
		await expect(efetivacao.efetuar(7)).rejects.toMatchObject({ status: 409 });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
	test('estornar recusa título com desconto cancelado e lançamento conciliado', async () => {
		falso.quando(/FROM fin\.desc_duplic WHERE CODIGO/, [desconto({ situacao: 'D', pgto_juros: 80 })]);
		falso.quando(/DATA_CANCEL > '1900-01-01'/, [{ qtd: 1 }]);
		await expect(efetivacao.estornar(7)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/cancelado/) });
		falso.quando(/DATA_CANCEL > '1900-01-01'/, [{ qtd: 0 }]);
		falso.quando(/FROM fin\.sai_duplic S LEFT JOIN fin\.ct_receb R ON R\.CODIGO = S\.COD_DUPLIC WHERE S\.COD_DESC = :c/, [{ id: 1, codigo: 50, movimento: 300, documento: 'A', valor: 600 }]);
		falso.quando(/FROM fin\.mv_conta WHERE CODIGO/, [{ id: 300, conta: 3, tipo: 'C', valor: 600, conciliado: 'S' }]);
		await expect(efetivacao.estornar(7)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/conciliado/) });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
});
