/*
 * Testes do serviço único de baixa (services/financeiro/baixa/), sem banco: validação do pedido, destino (caixa aberto
 * do usuário ou conta), gravações da baixa no caixa e na conta, estorno e as recusas, com o banco falso de
 * test/financeiro/banco_falso.js. Rodar: npx jest test/financeiro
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
const HOJE = b.agora().data;
const titulo = (x = {}) => ({
	codigo: 10, filial: 1, documento: 'NF 123-1', pessoa: 55, valor: 100, valor_pago: 0, data_pagamento: '0000-00-00', desconto: 0, juros: 0, multa: 0,
	acrescimo: 0, plano: 12, centro: 3, cod_caixa: 0, agrup_destino: 0, tipo_recebimento: 1, liberado: 'S', vendedor: 7, projeto: null, atividade: null, ...x,
});
const sessao = (x = {}) => ({
	id: 50, caixa: 3, caixa_nome: 'Caixa da loja', filial: 1, operador: 7, operador_nome: 'Operador', situacao: 'A', chave_conta: 0,
	gravado_dinheiro: 0, gravado_cheque_recebido: 0, gravado_cartao: 0, gravado_pix: 0, gravado_cheque_emitido: 0, gravado_credito_cliente: 0, gravado_credito_fornecedor: 0, ...x,
});
const tituloNoBanco = (tab, t) => falso.quando(new RegExp(`FROM fin\\.${tab} WHERE CODIGO = :codigo`), (r) => (Number(r.codigo) === t.codigo ? [{ ...t }] : []));
const caixaAberto = (s) => falso.quando(/WHERE MC\.COD_VEND = :usuario AND MC\.STATUS = 'A'/, s ? [s] : []);

beforeEach(() => falso.limpar());

describe('pedido e regras sem banco', () => {
	test('total devido = valor − desconto + juros + multa + acréscimo (ajustes da tela valem sobre os do título)', () => {
		expect(baixa.totalDevido(titulo({ desconto: 5, juros: 2, multa: 1, acrescimo: 0.5 }))).toBe(98.5);
		expect(baixa.totalDevido(titulo({ desconto: 5 }), { desconto: 0, juros: 3 })).toBe(103);
	});

	test('pedido inválido lista todos os problemas (422)', () => {
		expect(() => baixa.normalizarPedido({ tipo: 'X', titulos: [], especie: 'C' })).toThrow(/Tipo de título inválido.*ao menos um título.*dinheiro \(D\) ou Pix/);
		try { baixa.normalizarPedido({ tipo: 'R', titulos: [1, 1], data: '2026-13-40' }); } catch (e) {
			expect(e.status).toBe(422);
			expect(e.detalhes.erros).toEqual(expect.arrayContaining(['Título repetido na lista: 1.', 'Data do pagamento inválida.']));
		}
		expect(() => baixa.normalizarPedido({ tipo: 'R', titulos: [1], especie: 'X' })).toThrow(/conta que recebe o Pix/);
	});

	test('recusa título baixado, agrupado e baixa parcial (409)', () => {
		const pedido = baixa.normalizarPedido({ tipo: 'R', titulos: [{ codigo: 1 }, { codigo: 2 }, { codigo: 3, valor_pago: 40 }] });
		const lidos = new Map([[1, { ...titulo({ codigo: 1 }), baixado: true, data_pagamento: '2026-10-01' }], [2, { ...titulo({ codigo: 2, agrup_destino: 9 }), baixado: false }], [3, { ...titulo({ codigo: 3 }), baixado: false }]]);
		try { baixa.conferirTitulos(pedido, lidos); throw new Error('não recusou'); } catch (e) {
			expect(e.status).toBe(409);
			expect(e.detalhes.erros).toHaveLength(3);
			expect(e.message).toMatch(/já está baixado em 01\/10\/2026.*agrupado.*baixa parcial/);
		}
	});
});

describe('baixa', () => {
	test('com o caixa do usuário aberto: lança no caixa, vincula em caixas_mvtos, grava COD_CAIXA e regrava os saldos', async () => {
		tituloNoBanco('ct_receb', titulo());
		caixaAberto(sessao());
		const r = await baixa.baixar({ tipo: 'R', titulos: [{ codigo: 10, juros: 2 }], data: '2026-11-02' }, { usuario: 7 });
		expect(r.destino).toMatchObject({ tipo: 'caixa', sessao: 50 });
		expect(r.cod_baixa).toBe(777);
		const [mc] = falso.gravados(/INSERT INTO fin\.mv_caixa/);
		expect(mc.repl).toMatchObject({ sessao: 50, tipo: 'C', especie: 'D', valor: 102 });
		const [vinc] = falso.gravados(/INSERT INTO fin\.caixas_mvtos/);
		expect(vinc.repl).toMatchObject({ titulo: 10, tipo: 'R', codBaixa: 777 });
		const [up] = falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO/);
		expect(up.sql).toMatch(/COD_CAIXA = :caixa/);
		expect(up.repl).toMatchObject({ data: '2026-11-02', valor: 102, juros: 2, caixa: 50, codigo: 10 });
		expect(falso.gravados(/UPDATE fin\.mov_caixa SET SALDO_DINHEIRO/)).toHaveLength(1);
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)).toHaveLength(0);
	});

	test('pagamento pelo caixa é débito em dinheiro', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		caixaAberto(sessao());
		// O pagamento sai do dinheiro do caixa: a sessão precisa ter saldo (senão a baixa é recusada, como no desktop)
		jest.spyOn(require('../../services/financeiro/caixa_balcao'), 'saldosDaSessao').mockResolvedValueOnce({ dinheiro: 1000 });
		await baixa.baixar({ tipo: 'P', titulos: [20] }, { usuario: 7 });
		expect(falso.gravados(/INSERT INTO fin\.mv_caixa/)[0].repl).toMatchObject({ tipo: 'D', especie: 'D', valor: 100 });
		expect(falso.gravados(/UPDATE fin\.ct_pagar SET DATA_PGTO/)[0].repl).toMatchObject({ data: HOJE, caixa: 50 });
	});

	test('pagamento pelo caixa maior que o dinheiro da sessão é recusado (422), sem gravar nada', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		caixaAberto(sessao());
		jest.spyOn(require('../../services/financeiro/caixa_balcao'), 'saldosDaSessao').mockResolvedValueOnce({ dinheiro: 50 });
		await expect(baixa.baixar({ tipo: 'P', titulos: [20] }, { usuario: 7 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Saldo em dinheiro insuficiente/) });
		expect(falso.gravados(/INSERT INTO fin\.mv_caixa/)).toHaveLength(0);
	});

	test('pagamento sem caixa em data diferente de hoje exige 115.14', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		await expect(baixa.baixar({ tipo: 'P', titulos: [20], data: '2026-01-05', conta: 4 }, { usuario: 7, podeAlterarData: false, avisoData: 'sem 115.14' }))
			.rejects.toMatchObject({ status: 403, message: 'sem 115.14' });
	});

	test('Pix pelo caixa: lançamento X no caixa e crédito na conta do Pix, os dois vinculados ao título', async () => {
		tituloNoBanco('ct_receb', titulo());
		caixaAberto(sessao());
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [{ codigo: 4, nome: 'Banco do Brasil', tipo: 'B', filial: 1, ativa: 'S' }]);
		await baixa.baixar({ tipo: 'R', titulos: [10], especie: 'X', contaPix: 4 }, { usuario: 7 });
		expect(falso.gravados(/INSERT INTO fin\.mv_caixa/)[0].repl).toMatchObject({ especie: 'X', pix: 4 });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)[0].repl).toMatchObject({ conta: 4, tipo: 'C', valor: 100 });
		expect(falso.gravados(/INSERT INTO fin\.contas_mvtos/)).toHaveLength(1);
		expect(falso.gravados(/INSERT INTO fin\.caixas_mvtos/)).toHaveLength(1);
	});

	test('sem caixa aberto: lança na conta informada (saldo da conta + contas_mvtos), sem COD_CAIXA', async () => {
		tituloNoBanco('ct_receb', titulo());
		caixaAberto(null);
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [{ codigo: 4, nome: 'Banco do Brasil', tipo: 'B', filial: 1, ativa: 'S' }]);
		const r = await baixa.baixar({ tipo: 'R', titulos: [10], conta: 4, data: '2026-11-02' }, { usuario: 7 });
		expect(r.destino).toMatchObject({ tipo: 'conta', conta: 4 });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)[0].repl).toMatchObject({ conta: 4, tipo: 'C', valor: 100, data: '2026-11-02', plano: 12, centro: 3 });
		expect(falso.gravados(/UPDATE fin\.ct_mvto SET SALDO_SISTEMA = SALDO_SISTEMA \+/)).toHaveLength(1);
		expect(falso.gravados(/INSERT INTO fin\.contas_mvtos/)[0].repl).toMatchObject({ titulo: 10, tipo: 'R', codBaixa: 777 });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO/)[0].sql).not.toMatch(/COD_CAIXA/);
		expect(falso.gravados(/mv_caixa|mov_caixa/)).toHaveLength(0);
	});

	test('sem caixa aberto e sem conta: 422; conta do tipo caixa: 422', async () => {
		tituloNoBanco('ct_receb', titulo());
		caixaAberto(null);
		await expect(baixa.baixar({ tipo: 'R', titulos: [10] }, { usuario: 7 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Abra o caixa/) });
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [{ codigo: 3, nome: 'Caixa', tipo: 'C', filial: 1 }]);
		await expect(baixa.baixar({ tipo: 'R', titulos: [10], conta: 3 }, { usuario: 7 })).rejects.toMatchObject({ status: 422 });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('título inexistente ou já baixado não grava nada', async () => {
		tituloNoBanco('ct_receb', titulo({ valor_pago: 100, data_pagamento: '2026-10-01' }));
		caixaAberto(sessao());
		await expect(baixa.baixar({ tipo: 'R', titulos: [10, 11] }, { usuario: 7 })).rejects.toMatchObject({ status: 409 });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
});

describe('estorno da baixa', () => {
	const baixado = titulo({ valor_pago: 100, data_pagamento: '2026-11-02', cod_caixa: 50 });

	test('tira do caixa (lançamento e vínculo), devolve o título para em aberto e regrava os saldos da sessão fechada', async () => {
		tituloNoBanco('ct_receb', baixado);
		falso.quando(/AS cheques/, [{ cheques: 0, creditos_caixa: 0, creditos_conta: 0, cartoes: 0 }]);
		falso.quando(/FROM fin\.caixas_mvtos x LEFT JOIN fin\.mv_caixa m/, [{ id: 5, lancamento: 900, cod_baixa: 777, sessao: 50 }]);
		falso.quando(/FROM fin\.mov_caixa MC[\s\S]*WHERE MC\.CODIGO = :sessao/, [sessao({ situacao: 'F' })]);
		const r = await baixa.estornar({ tipo: 'R', codigo: 10 });
		expect(r.sessoes).toEqual([50]);
		expect(falso.gravados(/DELETE FROM fin\.caixas_mvtos/)).toHaveLength(1);
		expect(falso.gravados(/DELETE FROM fin\.mv_caixa WHERE CODIGO = :id/)[0].repl).toEqual({ id: 900 });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO = '0000-00-00', VALOR_PAGO = 0, COD_CAIXA = 0/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE fin\.mov_caixa SET SALDO_DINHEIRO/)).toHaveLength(1);
	});

	test('tira da conta desfazendo o saldo; recusa lançamento conciliado', async () => {
		tituloNoBanco('ct_receb', titulo({ valor_pago: 100, data_pagamento: '2026-11-02' }));
		falso.quando(/AS cheques/, [{ cheques: 0, creditos_caixa: 0, creditos_conta: 0, cartoes: 0 }]);
		falso.quando(/FROM fin\.contas_mvtos\s+WHERE PAGAR_RECEB = :tipo AND CT_PAGAR_RECEB = :titulo/, [{ id: 6, lancamento: 300, cod_baixa: 777 }]);
		falso.quando(/FROM fin\.mv_conta WHERE CODIGO = :id/, [{ id: 300, conta: 4, tipo: 'C', valor: 100, conciliado: 'S', data_conciliacao: '2026-11-03' }]);
		await expect(baixa.estornar({ tipo: 'R', codigo: 10 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/conciliado em 03\/11\/2026/) });
		falso.quando(/FROM fin\.mv_conta WHERE CODIGO = :id/, [{ id: 300, conta: 4, tipo: 'C', valor: 100, conciliado: 'N' }]);
		await baixa.estornar({ tipo: 'R', codigo: 10 });
		expect(falso.gravados(/UPDATE fin\.ct_mvto SET SALDO_SISTEMA = SALDO_SISTEMA - :valor/)[0].repl).toMatchObject({ valor: 100, conta: 4 });
		expect(falso.gravados(/DELETE FROM fin\.mv_conta WHERE/)).toHaveLength(1);
		// O rateio do lançamento sai junto (TRateioUtils.excluirMovimentoRateio do desktop)
		expect(falso.gravados(/DELETE FROM fin\.mv_conta_rateio/)).toHaveLength(1);
		expect(falso.gravados(/DELETE FROM fin\.contas_mvtos/)).toHaveLength(1);
	});

	test('recusa: título em aberto, caixa encerrado e baixa com cheque/cartão (desktop)', async () => {
		tituloNoBanco('ct_receb', titulo());
		await expect(baixa.estornar({ tipo: 'R', codigo: 10 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/não está baixado/) });
		falso.limpar();
		tituloNoBanco('ct_receb', baixado);
		falso.quando(/AS cheques/, [{ cheques: 1, creditos_caixa: 0, creditos_conta: 0, cartoes: 2 }]);
		await expect(baixa.estornar({ tipo: 'R', codigo: 10 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/cheque e cartão/) });
		falso.quando(/AS cheques/, [{ cheques: 0, creditos_caixa: 0, creditos_conta: 0, cartoes: 0 }]);
		falso.quando(/FROM fin\.caixas_mvtos x LEFT JOIN fin\.mv_caixa m/, [{ id: 5, lancamento: 900, cod_baixa: 777, sessao: 50 }]);
		falso.quando(/FROM fin\.mov_caixa MC[\s\S]*WHERE MC\.CODIGO = :sessao/, [sessao({ situacao: 'E' })]);
		await expect(baixa.estornar({ tipo: 'R', codigo: 10 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/encerrado/) });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
});

describe('baixas de outras rotinas pelo serviço', () => {
	test('gerarPagamentoBaixado (conciliadora): título a pagar, baixa, débito conciliado, saldos e vínculo', async () => {
		const logs = [];
		await baixa.gerarPagamentoBaixado('T', logs, { data: '2026-11-01', centro: 2, valor: 3.5, plano: 8, filial: 1, fornecedor: 9, conta: 4, tipoPagamento: 1, documento: '123', historico: 'CONCILIAÇÃO' });
		expect(falso.gravados(/INSERT INTO fin\.ct_pagar/)[0].repl).toMatchObject({ valor: 3.5, historico: 'CONCILIACAO' });
		// Nasce pago (fora da aprovação por alçada): valor pago e data no próprio INSERT
		expect(falso.gravados(/INSERT INTO fin\.ct_pagar/)[0].repl).toMatchObject({ valorPago: 3.5, dataPgto: '2026-11-01' });
		expect(falso.gravados(/UPDATE fin\.ct_pagar SET DATA_PGTO/)).toHaveLength(0);
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)[0].repl).toMatchObject({ tipo: 'D', conciliado: 'S', conciliacao: '2026-11-01' });
		expect(falso.gravados(/UPDATE fin\.ct_mvto/)).toHaveLength(2);
		expect(falso.gravados(/INSERT INTO fin\.contas_mvtos/)[0].repl).toMatchObject({ tipo: 'P', codBaixa: 777 });
		expect(logs.map((l) => l[0])).toEqual(['1', '5']);
	});

	test('baixarPeloExtrato: um lançamento conciliado (saldo do sistema e conciliado), vínculo com COD_BAIXA e baixa com juros', async () => {
		tituloNoBanco('ct_receb', titulo({ codigo: 10, valor: 100 }));
		const r = await baixa.baixarPeloExtrato('T', { conta: 4, tipoLancamento: 'C', data: '2026-10-23', valorLinha: 103, historico: 'h', codBaixa: 777, titulos: [{ tipo: 'R', codigo: 10, valorPago: 103, juros: 3 }] });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)[0].repl).toMatchObject({ conta: 4, tipo: 'C', valor: 103, conciliado: 'S', conciliacao: '2026-10-23', data: '2026-10-23' });
		expect(falso.gravados(/UPDATE fin\.ct_mvto SET SALDO_SISTEMA/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE fin\.ct_mvto SET SALDO_CONCILIADO/)).toHaveLength(1);
		expect(falso.gravados(/INSERT INTO fin\.contas_mvtos/)[0].repl).toMatchObject({ titulo: 10, tipo: 'R', codBaixa: 777 });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO/)[0].repl).toMatchObject({ data: '2026-10-23', valor: 103, juros: 3 });
		expect(r.titulos[0].depois).toMatchObject({ valor_pago: 103, juros: 3 });
	});

	test('baixarPeloExtrato nunca quita com valor diferente sem escolha (409) e confere a soma da linha', async () => {
		tituloNoBanco('ct_receb', titulo({ codigo: 10, valor: 100 }));
		await expect(baixa.baixarPeloExtrato('T', { conta: 4, tipoLancamento: 'C', data: '2026-10-23', valorLinha: 90, historico: 'h', codBaixa: 1, titulos: [{ tipo: 'R', codigo: 10, valorPago: 90 }] }))
			.rejects.toMatchObject({ status: 409, message: expect.stringMatching(/diferente do total/) });
		await expect(baixa.baixarPeloExtrato('T', { conta: 4, tipoLancamento: 'C', data: '2026-10-23', valorLinha: 150, historico: 'h', codBaixa: 1, titulos: [{ tipo: 'R', codigo: 10, valorPago: 100 }] }))
			.rejects.toMatchObject({ status: 409, message: expect.stringMatching(/soma dos títulos/) });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('baixarPeloExtrato com desconto e baixa parcial (título novo com o restante)', async () => {
		tituloNoBanco('ct_receb', titulo({ codigo: 10, valor: 100, vencimento: '2026-10-20' }));
		await baixa.baixarPeloExtrato('T', { conta: 4, tipoLancamento: 'C', data: '2026-10-23', valorLinha: 95, historico: 'h', codBaixa: 1, titulos: [{ tipo: 'R', codigo: 10, valorPago: 95, desconto: 5 }] });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO/)[0].repl).toMatchObject({ valor: 95, desconto: 5 });
		falso.limpar();
		tituloNoBanco('ct_receb', titulo({ codigo: 10, valor: 100, vencimento: '2026-10-20' }));
		falso.quando(/FROM information_schema\.COLUMNS/, [{ c: 'CODIGO' }, { c: 'VALOR' }, { c: 'VENCIMENTO' }, { c: 'CLIENTE' }]);
		const r = await baixa.baixarPeloExtrato('T', { conta: 4, tipoLancamento: 'C', data: '2026-10-23', valorLinha: 60, historico: 'h', codBaixa: 1, titulos: [{ tipo: 'R', codigo: 10, valorPago: 60, parcial: { vencimentoRestante: '2026-11-20' } }] });
		const copia = falso.gravados(/INSERT INTO fin\.ct_receb \(`VALOR`, `VENCIMENTO`, `CLIENTE`\)/)[0];
		expect(copia.repl).toMatchObject({ restante: 40, venc: '2026-11-20' });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET VALOR = :valor, PARCIAL = 'S'/)[0].repl).toMatchObject({ valor: 60 });
		expect(r.titulos[0].parcial).toMatchObject({ restante: 40 });
	});

	test('baixa parcial recusada para título rateado ou com comissão (409)', async () => {
		tituloNoBanco('ct_receb', titulo({ codigo: 10, valor: 100 }));
		falso.quando(/FROM fin\.ct_rateio/, [{ qtd: 1 }]);
		await expect(baixa.baixarPeloExtrato('T', { conta: 4, tipoLancamento: 'C', data: '2026-10-23', valorLinha: 60, historico: 'h', codBaixa: 1, titulos: [{ tipo: 'R', codigo: 10, valorPago: 60, parcial: {} }] }))
			.rejects.toMatchObject({ status: 409, message: expect.stringMatching(/rateado/) });
		falso.quando(/FROM fin\.ct_rateio/, [{ qtd: 0 }]);
		falso.quando(/FROM pri\.comis_pgto/, [{ qtd: 2 }]);
		await expect(baixa.baixarPeloExtrato('T', { conta: 4, tipoLancamento: 'C', data: '2026-10-23', valorLinha: 60, historico: 'h', codBaixa: 1, titulos: [{ tipo: 'R', codigo: 10, valorPago: 60, parcial: {} }] }))
			.rejects.toMatchObject({ status: 409, message: expect.stringMatching(/comissão/) });
	});

	test('conta.conciliar e conta.desconciliar mexem no saldo conciliado pelo tipo de cada lançamento, no cheque emitido e liberam a linha do extrato', async () => {
		const mv = { id: 900, conta: 4, data: '2026-10-22', tipo: 'D', valor: 50, historico: 'x', conciliado: 'N', data_conciliacao: '0000-00-00', plano: 1, centro: 0 };
		falso.quando(/FROM fin\.mv_conta WHERE CODIGO = :id FOR UPDATE/, [{ id: 900 }]);
		falso.quando(/FROM fin\.mv_conta WHERE CODIGO = :id$/m, [mv]);
		falso.quando(/SELECT CODIGO AS id, CONTA AS conta/, [mv]);
		await baixa.conta.conciliar('T', 900, '2026-10-23');
		expect(falso.gravados(/UPDATE fin\.mv_conta SET CONCILIADO = 'S'/)[0].repl).toMatchObject({ dia: '2026-10-23', id: 900 });
		expect(falso.gravados(/SALDO_CONCILIADO = SALDO_CONCILIADO -/)[0].repl).toMatchObject({ valor: 50, conta: 4 });
		expect(falso.gravados(/UPDATE fin\.che_emit SET SITUACAO = 'B'/)).toHaveLength(1);
		falso.limpar();
		const conc = { ...mv, conciliado: 'S', data_conciliacao: '2026-10-23' };
		falso.quando(/FROM fin\.mv_conta WHERE CODIGO = :id FOR UPDATE/, [{ id: 900 }]);
		falso.quando(/SELECT CODIGO AS id, CONTA AS conta/, [conc]);
		falso.quando(/FROM pub\.cad_extratobanco_linhas/, [{ codigo: 55, mv: '900' }]);
		const r = await baixa.conta.desconciliar('T', 900);
		expect(falso.gravados(/SALDO_CONCILIADO = SALDO_CONCILIADO \+/)[0].repl).toMatchObject({ valor: 50 });
		expect(falso.gravados(/UPDATE fin\.che_emit SET SITUACAO = 'A'/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE pub\.cad_extratobanco_linhas SET CONCILIADO = 'N'/)[0].repl).toMatchObject({ codigo: 55, unico: true, id: 900 });
		expect(r.linhas).toEqual([55]);
		await expect(baixa.conta.conciliar('T', 900, '2026-10-23')).rejects.toMatchObject({ status: 409 });
	});
});

describe('aceite do título a pagar (parâmetro da empresa PAG_ACEITE)', () => {
	const lidos = (aceite, filial = 1) => new Map([[10, { codigo: 10, filial, documento: 'NF 1', aceite }]]);
	const empresa = (v) => falso.quando(/SELECT PAG_ACEITE AS v FROM pri\.empresas/, () => [{ v }]);

	test('empresa que exige aceite recusa título sem aceite (409)', async () => {
		empresa('S');
		await expect(baixa.conferirAceite({ tipo: 'P' }, lidos(''), 'T')).rejects.toMatchObject({ status: 409 });
	});
	test('empresa que exige aceite baixa título com aceite', async () => {
		empresa('S');
		await expect(baixa.conferirAceite({ tipo: 'P' }, lidos('S'), 'T')).resolves.toBeUndefined();
	});
	test('empresa sem a exigência baixa sem aceite; recebimentos não conferem', async () => {
		empresa('N');
		await expect(baixa.conferirAceite({ tipo: 'P' }, lidos(''), 'T')).resolves.toBeUndefined();
		empresa('S');
		await expect(baixa.conferirAceite({ tipo: 'R' }, lidos(''), 'T')).resolves.toBeUndefined();
	});
});

describe('baixa de pagamentos: parcial, a maior, troco e antecipar (BAIXAR_PAGAR.pas)', () => {
	const motor = require('../../services/financeiro/alcada/motor');
	const semCaixa = () => {
		caixaAberto(null);
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [{ codigo: 4, nome: 'Banco do Brasil', tipo: 'B', filial: 1, ativa: 'S' }]);
	};
	beforeEach(() => {
		jest.spyOn(motor, 'comMotor').mockImplementation(async (t, rotina) => rotina());
		jest.spyOn(motor, 'herdarAutorizacao').mockResolvedValue();
	});
	afterEach(() => jest.restoreAllMocks());

	test('valor pago, troco e "Antecipar" só valem para pagamentos (422)', () => {
		expect(() => baixa.normalizarPedido({ tipo: 'R', titulos: [1], valor: 50 })).toThrow(/baixa de pagamentos/);
		expect(() => baixa.normalizarPedido({ tipo: 'P', titulos: [1], valor: 0 })).toThrow(/Informe o valor pago/);
	});

	test('valor menor que o total pede confirmação (409) e, confirmado, divide o título refazendo o rateio', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20, vencimento: '2026-12-20' }));
		semCaixa();
		await expect(baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, valor: 60 }, { usuario: 7 })).rejects.toMatchObject({ status: 409, detalhes: { parcial: true, falta: 40 } });
		expect(falso.estado.gravacoes).toHaveLength(0);
		falso.quando(/FROM information_schema\.COLUMNS/, [{ c: 'CODIGO' }, { c: 'VALOR' }, { c: 'VENCIMENTO' }, { c: 'FORNECEDOR' }]);
		falso.quando(/FROM fin\.ct_rateio WHERE PAGAR_ID = :c ORDER BY ID/, [{ id: 1, percentual: 60 }, { id: 2, percentual: 40 }]);
		falso.quando(/COUNT\(\*\) AS qtd FROM fin\.ct_rateio/, [{ qtd: 2 }]);
		const r = await baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, valor: 60, parcial: true }, { usuario: 7 });
		expect(r.parcial).toBe(true);
		expect(falso.gravados(/INSERT INTO fin\.ct_pagar \(`VALOR`/)[0].repl).toMatchObject({ restante: 40 });
		expect(falso.gravados(/INSERT INTO fin\.ct_rateio/)).toHaveLength(2);
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)[0].repl).toMatchObject({ tipo: 'D', valor: 60 });
		expect(falso.gravados(/UPDATE fin\.ct_pagar SET DATA_PGTO/)[0].repl).toMatchObject({ valor: 60 });
	});

	test('baixa parcial de vários títulos é recusada (422)', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		falso.quando(/FROM fin\.ct_pagar WHERE CODIGO = :codigo/, (r) => [titulo({ codigo: Number(r.codigo) })]);
		semCaixa();
		await expect(baixa.baixar({ tipo: 'P', titulos: [20, 21], conta: 4, valor: 150, parcial: true }, { usuario: 7 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/vários títulos/) });
	});

	test('valor maior que o total pede confirmação (409) e, confirmado, gera crédito do fornecedor ligado à baixa', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		semCaixa();
		await expect(baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, valor: 150 }, { usuario: 7 })).rejects.toMatchObject({ status: 409, detalhes: { superior: true, sobra: 50 } });
		const r = await baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, valor: 150, superior: true }, { usuario: 7 });
		expect(r.credito_gerado).toBe(50);
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)[0].repl).toMatchObject({ tipo: 'D', valor: 150 });
		expect(falso.gravados(/INSERT INTO fin\.cred_forn/)[0].repl).toMatchObject({ fornecedor: 55, valor: 50, tipo: 'C' });
		expect(falso.gravados(/INSERT INTO fin\.contas_cred/)[0].sql).toMatch(/'P'/);
		expect(falso.gravados(/UPDATE fin\.ct_pagar SET DATA_PGTO/)[0].repl).toMatchObject({ valor: 100 });
	});

	test('troco: só quando o valor passa do total (422); na conta volta num crédito à parte', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		semCaixa();
		await expect(baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, valor: 90, troco: 10, parcial: true }, { usuario: 7 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/zere o troco/) });
		await baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, valor: 120, troco: 20 }, { usuario: 7 });
		const mv = falso.gravados(/INSERT INTO fin\.mv_conta/).map((g) => g.repl);
		expect(mv).toEqual([expect.objectContaining({ tipo: 'D', valor: 120 }), expect.objectContaining({ tipo: 'C', valor: 20 })]);
		expect(falso.gravados(/INSERT INTO fin\.cred_forn/)).toHaveLength(0);
	});

	test('no caixa: sai o valor pago (sem o troco) e o valor a mais entra como crédito com o fornecedor (espécie F)', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		caixaAberto(sessao());
		jest.spyOn(require('../../services/financeiro/caixa_balcao'), 'saldosDaSessao').mockResolvedValueOnce({ dinheiro: 1000 });
		await baixa.baixar({ tipo: 'P', titulos: [20], valor: 160, troco: 10, superior: true }, { usuario: 7 });
		const mc = falso.gravados(/INSERT INTO fin\.mv_caixa/).map((g) => g.repl);
		expect(mc).toEqual([expect.objectContaining({ tipo: 'D', especie: 'D', valor: 150 }), expect.objectContaining({ tipo: 'C', especie: 'F', valor: 50 })]);
		expect(falso.gravados(/INSERT INTO fin\.caixas_cred/)).toHaveLength(1);
	});

	test('"Antecipar": o valor pago vira crédito do fornecedor e o título fica marcado', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		semCaixa();
		await baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, antecipar: true }, { usuario: 7 });
		expect(falso.gravados(/INSERT INTO fin\.cred_forn/)[0].repl).toMatchObject({ valor: 100, tipo: 'C' });
		expect(falso.gravados(/UPDATE fin\.ct_pagar SET DATA_PGTO/)[0].repl).toMatchObject({ x_PAGAMENTO_ANTECIPADO: 'S' });
	});

	test('estorno desfaz o crédito gerado e recusa quando ele já foi usado (409)', async () => {
		const pago = titulo({ codigo: 20, valor_pago: 100, data_pagamento: '2026-11-02' });
		tituloNoBanco('ct_pagar', pago);
		falso.quando(/AS cheques/, [{ cheques: 0, creditos_caixa: 0, creditos_conta: 1, cartoes: 0 }]);
		falso.quando(/FROM fin\.contas_cred X LEFT JOIN fin\.cred_forn/, [{ tabela: 'contas_cred', id: 8, titulo: 20, credito: 300, cod_baixa: 777, fornecedor: 55, valor: 50, tipo: 'C' }]);
		falso.quando(/AS qtd FROM fin\.contas_cred WHERE PAGAR_RECEB = 'P'|SELECT \(SELECT COUNT\(\*\) FROM fin\.contas_cred WHERE PAGAR_RECEB = 'P' AND CREDITO/, [{ qtd: 1 }]);
		falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :fornecedor/, [{ codigo: 55, nome: 'Fornecedor', credito: 20 }]);
		await expect(baixa.estornar({ tipo: 'P', codigo: 20 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/já foi usado/) });
		falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :fornecedor/, [{ codigo: 55, nome: 'Fornecedor', credito: 80 }]);
		const r = await baixa.estornar({ tipo: 'P', codigo: 20 });
		expect(r.creditos).toEqual([expect.objectContaining({ codigo: 300, valor: 50, excluido: true })]);
		expect(falso.gravados(/DELETE FROM fin\.cred_forn/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE pub\.cad_forn SET CREDITO = IFNULL\(CREDITO, 0\) -/)[0].repl).toMatchObject({ valor: 50 });
	});
});

describe('baixa de pagamentos: crédito do fornecedor e cheques (BAIXAR_PAGAR.pas)', () => {
	const motor = require('../../services/financeiro/alcada/motor');
	const semCaixa = () => {
		caixaAberto(null);
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [{ codigo: 4, nome: 'Banco do Brasil', tipo: 'B', filial: 1, ativa: 'S' }]);
	};
	const credito = (valor) => falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :fornecedor/, (r) => [{ codigo: Number(r.fornecedor), nome: `Fornecedor ${r.fornecedor}`, credito: valor }]);
	const folha = (x = {}) => falso.quando(/FROM fin\.che_emit ce LEFT JOIN fin\.ct_mvto cm/, [{ codigo: 900, numero: '000123', conta: 4, situacao: 'A', valor: 0, chave_mvto: 0, conta_nome: 'Banco do Brasil', tipo_conta: 'B', filial: 1, ativa: 'S', ...x }]);
	const recebido = (x = {}) => falso.quando(/FROM fin\.cheques WHERE CODIGO IN/, [{ codigo: 31, numero: '555', banco: '001', emitente: 'Cliente', valor: 100, vencimento: '2026-12-30', situacao: 'C', ...x }]);
	beforeEach(() => {
		jest.spyOn(motor, 'comMotor').mockImplementation(async (t, rotina) => rotina());
		jest.spyOn(motor, 'herdarAutorizacao').mockResolvedValue();
	});
	afterEach(() => jest.restoreAllMocks());

	test('formas só nos pagamentos e conferidas (422)', () => {
		expect(() => baixa.normalizarPedido({ tipo: 'R', titulos: [1], formas: { dinheiro: 10 } })).toThrow(/baixa de pagamentos/);
		try { baixa.normalizarPedido({ tipo: 'P', titulos: [1], formas: { cheques_emitidos: [{ folha: 9 }, { folha: 9, valor: 1, vencimento: '2026-12-01' }] } }); throw new Error('não recusou'); } catch (e) {
			expect(e.status).toBe(422);
			expect(e.message).toMatch(/Cheque emitido 1: informe o valor, o vencimento.*mesma folha/);
		}
		expect(() => baixa.normalizarPedido({ tipo: 'P', titulos: [1], valor: 10, formas: { dinheiro: 10 } })).toThrow(/pelas formas/);
		// O controller normaliza e o serviço normaliza de novo: as formas não podem se perder
		const uma = baixa.normalizarPedido({ tipo: 'P', titulos: [1], formas: { dinheiro: 5, credito: { valor: 3, fornecedor: 9 }, cheques_emitidos: [{ folha: 7, valor: 2, vencimento: '2026-12-01' }], cheques_recebidos: [4] } });
		expect(baixa.normalizarPedido(uma).formas).toEqual(uma.formas);
		expect(uma.formas).toMatchObject({ dinheiro: 5, credito: { valor: 3, fornecedor: 9 }, emitidos: [{ folha: 7, valor: 2 }], recebidos: [4] });
	});

	test('crédito do fornecedor: débito no crédito, vínculo com o título e o restante em dinheiro na conta', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		semCaixa();
		credito(80);
		const r = await baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, formas: { dinheiro: 40, credito: { valor: 60 } } }, { usuario: 7 });
		expect(r.credito_usado).toBe(60);
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/).map((g) => g.repl)).toEqual([expect.objectContaining({ tipo: 'D', valor: 40 })]);
		expect(falso.gravados(/INSERT INTO fin\.cred_forn/)[0].repl).toMatchObject({ fornecedor: 55, valor: 60, tipo: 'D' });
		expect(falso.gravados(/UPDATE pub\.cad_forn SET CREDITO = IFNULL\(CREDITO, 0\) -/)[0].repl).toMatchObject({ valor: 60 });
		expect(falso.gravados(/INSERT INTO fin\.contas_cred/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE fin\.ct_pagar SET DATA_PGTO/)[0].repl).toMatchObject({ valor: 100, x_FORNECEDOR_CREDITO_ID: 55 });
	});

	test('crédito: acima do saldo (422), de outro fornecedor sem o parâmetro (422); pago a mais deixa de usar o crédito', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		semCaixa();
		credito(50);
		await expect(baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, formas: { dinheiro: 40, credito: { valor: 60 } } }, { usuario: 7 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/superior ao disponível/) });
		await expect(baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, formas: { dinheiro: 40, credito: { valor: 10, fornecedor: 99 } } }, { usuario: 7 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/próprio fornecedor/) });
		credito(80);
		const r = await baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, formas: { dinheiro: 50, credito: { valor: 80 } } }, { usuario: 7 });
		expect(r).toMatchObject({ credito_usado: 50, credito_gerado: 0 });
		expect(falso.gravados(/INSERT INTO fin\.cred_forn/).map((g) => g.repl)).toEqual([expect.objectContaining({ valor: 50, tipo: 'D' })]);
	});

	test('cheque emitido sem caixa: folha preenchida e débito na conta do cheque no vencimento; folha usada é recusada (409)', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		semCaixa();
		folha({ valor: 50 });
		const pedido = { tipo: 'P', titulos: [20], conta: 4, formas: { cheques_emitidos: [{ folha: 900, valor: 100, vencimento: '2027-01-10' }] } };
		await expect(baixa.baixar(pedido, { usuario: 7 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/não está mais em branco/) });
		folha();
		const r = await baixa.baixar(pedido, { usuario: 7 });
		expect(r.cheques_emitidos).toEqual([expect.objectContaining({ codigo: 900, numero: '000123', valor: 100 })]);
		const mv = falso.gravados(/INSERT INTO fin\.mv_conta/).map((g) => g.repl);
		expect(mv).toEqual([expect.objectContaining({ tipo: 'D', valor: 100, data: '2027-01-10' })]);
		expect(falso.gravados(/UPDATE fin\.che_emit SET FORNECEDOR/)[0].repl).toMatchObject({ fornecedor: 55, valor: 100, vencimento: '2027-01-10', codigo: 900 });
		expect(falso.gravados(/INSERT INTO fin\.contas_cheques/)[0].repl).toMatchObject({ titulo: 20, cheque: 900, emitRec: 'E', codBaixa: 777 });
	});

	test('cheque recebido repassado: situação P com o fornecedor, sem lançamento na conta; no caixa, lançamento de cheque (R) e dinheiro à parte', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		semCaixa();
		recebido();
		await baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, formas: { cheques_recebidos: [31] } }, { usuario: 7 });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)).toHaveLength(0);
		expect(falso.gravados(/UPDATE fin\.cheques SET CONTA_DESTINO/)[0].repl).toMatchObject({ destino: 4, fornecedor: 55, codigo: 31 });
		expect(falso.gravados(/INSERT INTO fin\.contas_cheques/)[0].repl).toMatchObject({ emitRec: 'R' });

		falso.limpar();
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		recebido({ valor: 70 });
		caixaAberto(sessao());
		jest.spyOn(require('../../services/financeiro/caixa_balcao'), 'saldosDaSessao').mockResolvedValueOnce({ dinheiro: 1000 });
		await baixa.baixar({ tipo: 'P', titulos: [20], formas: { dinheiro: 30, cheques_recebidos: [31] } }, { usuario: 7 });
		const mc = falso.gravados(/INSERT INTO fin\.mv_caixa/).map((g) => g.repl);
		expect(mc).toEqual([expect.objectContaining({ tipo: 'D', especie: 'D', valor: 30 }), expect.objectContaining({ tipo: 'D', especie: 'R', valor: 70 })]);
		expect(falso.gravados(/UPDATE fin\.cheques SET CONTA_DESTINO/)[0].sql).toMatch(/COD_CAIXA = :sessao/);
	});

	test('cheque recebido que saiu da carteira é recusado (409); troco maior que o dinheiro (422)', async () => {
		tituloNoBanco('ct_pagar', titulo({ codigo: 20 }));
		semCaixa();
		recebido({ situacao: 'D' });
		await expect(baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, formas: { cheques_recebidos: [31] } }, { usuario: 7 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/não está mais em carteira/) });
		recebido({ valor: 120 });
		await expect(baixa.baixar({ tipo: 'P', titulos: [20], conta: 4, troco: 20, formas: { dinheiro: 10, cheques_recebidos: [31] } }, { usuario: 7 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/sai do dinheiro/) });
	});

	test('estorno: recusa cheque emitido compensado; desfaz folha, cheque recebido e crédito usado', async () => {
		const pago = titulo({ codigo: 20, valor_pago: 100, data_pagamento: '2026-11-02' });
		tituloNoBanco('ct_pagar', pago);
		falso.quando(/AS cheques/, [{ cheques: 2, creditos_caixa: 0, creditos_conta: 1, cartoes: 0 }]);
		falso.quando(/FROM fin\.contas_cred X LEFT JOIN fin\.cred_forn/, [{ tabela: 'contas_cred', id: 8, titulo: 20, credito: 300, cod_baixa: 777, fornecedor: 55, valor: 30, tipo: 'D' }]);
		falso.quando(/SELECT \(SELECT COUNT\(\*\) FROM fin\.contas_cred WHERE PAGAR_RECEB = 'P' AND CREDITO/, [{ qtd: 1 }]);
		credito(0);
		const vinc = (compensado) => falso.quando(/FROM fin\.contas_cheques CC\s+LEFT JOIN fin\.che_emit CE/, [
			{ id: 1, titulo: 20, cheque: 900, emit_rec: 'E', cod_baixa: 777, situacao: 'A', valor: 50, numero: '000123', vencimento: '2027-01-10', compensado, chave_mvto: 0, conta: 4 },
			{ id: 2, titulo: 20, cheque: 31, emit_rec: 'R', cod_baixa: 777, situacao: 'P', valor: 20, numero: '555', vencimento: '2026-12-30', compensado: 0, chave_mvto: 0, conta: null },
		]);
		vinc(1);
		await expect(baixa.estornar({ tipo: 'P', codigo: 20 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/já foram compensados/) });
		vinc(0);
		falso.quando(/FROM fin\.contas_cheques WHERE PAGAR_RECEB = 'P' AND EMIT_RECEB/, [{ qtd: 0 }]);
		const r = await baixa.estornar({ tipo: 'P', codigo: 20 });
		expect(r.cheques.emitidos).toEqual([expect.objectContaining({ codigo: 900 })]);
		expect(r.cheques.recebidos).toEqual([expect.objectContaining({ codigo: 31 })]);
		expect(falso.gravados(/UPDATE fin\.che_emit SET VALOR = 0/)[0].repl).toMatchObject({ c: 900 });
		expect(falso.gravados(/UPDATE fin\.cheques SET SITUACAO = 'C'/)[0].repl).toMatchObject({ c: 31 });
		expect(r.creditos).toEqual([expect.objectContaining({ codigo: 300, tipo: 'D', valor: 30, excluido: true })]);
		expect(falso.gravados(/UPDATE pub\.cad_forn SET CREDITO = IFNULL\(CREDITO, 0\) \+/)[0].repl).toMatchObject({ valor: 30 });
	});
});

describe('baixa de pagamentos: lote contábil (u_cadastroLoteContabil.pas)', () => {
	const contabil = require('../../services/financeiro/baixa/pagar_contabil');
	test('normalizar: exige histórico, contas, valor e contas diferentes', () => {
		expect(contabil.normalizar({}).erros).toEqual(expect.arrayContaining([expect.stringMatching(/ao menos um lançamento/), expect.stringMatching(/histórico do lote/)]));
		const r = contabil.normalizar({ historico: 'Lote', lancamentos: [{ debito: 1, credito: 1, valor: 10 }, { debito: 2, valor: 0 }] });
		expect(r.erros).toEqual([expect.stringMatching(/Lançamento 1: a conta de débito e a de crédito são a mesma/), expect.stringMatching(/Lançamento 2: informe conta de crédito, valor/)]);
	});
	test('normalizar: arredonda valores e limita textos', () => {
		const r = contabil.normalizar({ historico: ` ${'x'.repeat(300)} `, lancamentos: [{ debito: '9022', credito: '9005', valor: '600.005', historico: ' Energia ' }] });
		expect(r.erros).toEqual([]);
		expect(r.historico).toHaveLength(230);
		expect(r.lancamentos[0]).toMatchObject({ debito: 9022, credito: 9005, valor: 600.01, historico: 'Energia' });
	});
});
