/*
 * Baixa de títulos a receber: comissão (TIPO_PGTO_COMIS / LIBER_COMIS, como o desktop), parâmetro PERMITIR_BAIXA_MULTIPLA
 * e títulos gerados por agrupamento (baixa/estorno só no desktop). Sem banco: test/financeiro/banco_falso.js.
 * Rodar: npx jest test/financeiro
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), comTravaCodBaixa: (trabalho) => trabalho(), proximoCodigoBaixa: async () => 777,
		__falso: falso,
	};
});

const b = require('../../services/financeiro/baixa/banco');
const baixa = require('../../services/financeiro/baixa');

const falso = b.__falso;
const titulo = (x = {}) => ({
	codigo: 10, filial: 1, documento: 'NF 123-1', pessoa: 55, valor: 100, valor_pago: 0, data_pagamento: '0000-00-00', desconto: 0, juros: 0, multa: 0,
	acrescimo: 0, plano: 12, centro: 3, cod_caixa: 0, agrup_destino: 0, agrup_origem: 0, chave_mvto: 500, tipo_recebimento: 1, liberado: 'S', vendedor: 7,
	projeto: null, atividade: null, ...x,
});
const sessao = () => ({
	id: 50, caixa: 3, caixa_nome: 'Caixa da loja', filial: 1, operador: 7, operador_nome: 'Operador', situacao: 'A', chave_conta: 0,
	gravado_dinheiro: 0, gravado_cheque_recebido: 0, gravado_cartao: 0, gravado_pix: 0, gravado_cheque_emitido: 0, gravado_credito_cliente: 0, gravado_credito_fornecedor: 0,
});
const titulosNoBanco = (lista) => falso.quando(/FROM fin\.ct_receb WHERE CODIGO = :codigo/, (r) => lista.filter((t) => t.codigo === Number(r.codigo)).map((t) => ({ ...t })));
const caixaAberto = () => falso.quando(/WHERE MC\.COD_VEND = :usuario AND MC\.STATUS = 'A'/, [sessao()]);
const comissaoParam = (tipo, liberacao) => falso.quando(/SELECT TIPO_PGTO_COMIS AS tipo, LIBER_COMIS AS liberacao/, [{ tipo, liberacao }]);
const baixaMultipla = (v) => falso.quando(/SELECT PERMITIR_BAIXA_MULTIPLA AS v/, [{ v }]);

beforeEach(() => falso.limpar());

describe('comissão na baixa de títulos a receber', () => {
	test('por parcela, liberação ao pagar (AP): libera a comissão do título com a data de hoje', async () => {
		titulosNoBanco([titulo()]);
		caixaAberto();
		comissaoParam('P', 'AP');
		const r = await baixa.baixar({ tipo: 'R', titulos: [10] }, { usuario: 7 });
		const [up] = falso.gravados(/UPDATE pri\.comis_pgto SET LIBERADO = 'S'/);
		expect(up.sql).toMatch(/WHERE COD_NF = :nota AND COD_REC = :codigo/);
		expect(up.repl).toMatchObject({ nota: 500, codigo: 10, dia: b.agora().data });
		expect(r.titulos[0].comissao).toMatchObject({ feito: true, tipo: 'P' });
	});

	test('por parcela, liberação ao compensar (AC): libera o título e os do cheque que ele substituiu', async () => {
		titulosNoBanco([titulo()]);
		caixaAberto();
		comissaoParam('P', 'AC');
		await baixa.baixar({ tipo: 'R', titulos: [10] }, { usuario: 7 });
		const ups = falso.gravados(/UPDATE pri\.comis_pgto SET LIBERADO = 'S'/);
		expect(ups).toHaveLength(2);
		expect(ups[1].sql).toMatch(/RECEB_SUBST = :codigo/);
	});

	test('por faturamento: libera a nota inteira só quando não sobra parcela em aberto', async () => {
		titulosNoBanco([titulo()]);
		caixaAberto();
		comissaoParam('F', 'AP');
		falso.quando(/SELECT COUNT\(\*\) AS qtd FROM fin\.ct_receb WHERE IFNULL\(VALOR_PAGO, 0\) <= 0/, [{ qtd: 2 }]);
		const r = await baixa.baixar({ tipo: 'R', titulos: [10] }, { usuario: 7 });
		expect(falso.gravados(/comis_pgto/)).toHaveLength(0);
		expect(r.titulos[0].comissao).toMatchObject({ feito: false });

		falso.limpar();
		titulosNoBanco([titulo()]);
		caixaAberto();
		comissaoParam('F', 'AP');
		falso.quando(/SELECT COUNT\(\*\) AS qtd FROM fin\.ct_receb WHERE IFNULL\(VALOR_PAGO, 0\) <= 0/, [{ qtd: 0 }]);
		await baixa.baixar({ tipo: 'R', titulos: [10] }, { usuario: 7 });
		const [up] = falso.gravados(/UPDATE pri\.comis_pgto SET LIBERADO = 'S'/);
		expect(up.sql).toMatch(/WHERE COD_NF = :nota$/);
		expect(up.repl).toMatchObject({ nota: 500 });
	});

	test('liberação ao faturar (AF) ou pelo cartão (ACC) e baixa de título a pagar não mexem na comissão', async () => {
		for (const lib of ['AF', 'ACC']) {
			falso.limpar();
			titulosNoBanco([titulo()]);
			caixaAberto();
			comissaoParam('P', lib);
			await baixa.baixar({ tipo: 'R', titulos: [10] }, { usuario: 7 });
			expect(falso.gravados(/comis_pgto/)).toHaveLength(0);
		}
		falso.limpar();
		falso.quando(/FROM fin\.ct_pagar WHERE CODIGO = :codigo/, [titulo({ codigo: 20 })]);
		caixaAberto();
		comissaoParam('P', 'AP');
		// O pagamento sai do dinheiro do caixa: a sessão precisa ter saldo (senão a baixa é recusada, como no desktop)
		jest.spyOn(require('../../services/financeiro/caixa_balcao'), 'saldosDaSessao').mockResolvedValueOnce({ dinheiro: 1000 });
		await baixa.baixar({ tipo: 'P', titulos: [20] }, { usuario: 7 });
		expect(falso.gravados(/comis_pgto/)).toHaveLength(0);
	});

	test('estorno bloqueia de novo a comissão ainda não paga (por parcela e por faturamento)', async () => {
		const baixado = titulo({ valor_pago: 100, data_pagamento: '2026-11-02' });
		for (const [tipo, padrao] of [['P', /COMIS_PAGA <= 0 AND COD_REC = :codigo/], ['F', /COMIS_PAGA <= 0 AND COD_NF = :nota/]]) {
			falso.limpar();
			titulosNoBanco([baixado]);
			falso.quando(/AS cheques/, [{ cheques: 0, creditos_caixa: 0, creditos_conta: 0, cartoes: 0 }]);
			comissaoParam(tipo, 'AP');
			const r = await baixa.estornar({ tipo: 'R', codigo: 10 });
			const [up] = falso.gravados(/UPDATE pri\.comis_pgto SET LIBERADO = 'N'/);
			expect(up.sql).toMatch(padrao);
			expect(r.comissao).toMatchObject({ feito: true, tipo });
		}
	});
});

describe('regras da baixa de títulos a receber', () => {
	test('PERMITIR_BAIXA_MULTIPLA = N: um título por vez (422, nada gravado)', async () => {
		titulosNoBanco([titulo(), titulo({ codigo: 11 })]);
		caixaAberto();
		baixaMultipla('N');
		await expect(baixa.baixar({ tipo: 'R', titulos: [10, 11] }, { usuario: 7 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/um título por vez/) });
		expect(falso.estado.gravacoes).toHaveLength(0);
		// um título só continua liberado
		await baixa.baixar({ tipo: 'R', titulos: [10] }, { usuario: 7 });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO/)).toHaveLength(1);
	});

	test('PERMITIR_BAIXA_MULTIPLA = SIM_MESMO_PLANO_FINANCEIRO: recusa planos diferentes e aceita o mesmo plano', async () => {
		titulosNoBanco([titulo(), titulo({ codigo: 11, plano: 99 })]);
		caixaAberto();
		baixaMultipla('SIM_MESMO_PLANO_FINANCEIRO');
		await expect(baixa.baixar({ tipo: 'R', titulos: [10, 11] }, { usuario: 7 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/mesmo plano financeiro/) });
		falso.limpar();
		titulosNoBanco([titulo(), titulo({ codigo: 11 })]);
		caixaAberto();
		baixaMultipla('SIM_MESMO_PLANO_FINANCEIRO');
		await baixa.baixar({ tipo: 'R', titulos: [10, 11] }, { usuario: 7 });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO/)).toHaveLength(2);
	});

	test('título gerado por agrupamento: baixa e estorno ficam no desktop (409)', async () => {
		titulosNoBanco([titulo({ agrup_origem: 900 })]);
		caixaAberto();
		await expect(baixa.baixar({ tipo: 'R', titulos: [10] }, { usuario: 7 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/gerado por agrupamento/) });
		falso.limpar();
		titulosNoBanco([titulo({ agrup_origem: 900, valor_pago: 100, data_pagamento: '2026-11-02' })]);
		await expect(baixa.estornar({ tipo: 'R', codigo: 10 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/gerado por agrupamento/) });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
});

describe('comissão na conciliação do depósito de cheques', () => {
	test('"ao compensar o cheque" (ACC) libera com a data da conciliação; "ao compensar" (AC) com a de hoje, como o desktop', async () => {
		comissaoParam('P', 'ACC');
		falso.quando(/FROM fin\.cheques WHERE CHAVE_MVTO = :mv/, [{ codigo: 900 }]);
		await baixa.comissao.liberarNaConciliacao('T', 321, '2026-10-15');
		const [acc] = falso.gravados(/comis_pgto/);
		expect(acc.repl).toMatchObject({ dia: '2026-10-15', cheques: [900] });

		falso.limpar();
		comissaoParam('P', 'ACC');
		falso.quando(/FROM fin\.cheques WHERE CHAVE_MVTO = :mv/, [{ codigo: 900 }]);
		await baixa.comissao.liberarNaConciliacao('T', 321);
		expect(falso.gravados(/comis_pgto/)[0].repl.dia).toBe(b.agora().data);
	});
});
