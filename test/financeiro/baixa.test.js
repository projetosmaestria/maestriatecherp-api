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
		await baixa.baixar({ tipo: 'P', titulos: [20] }, { usuario: 7 });
		expect(falso.gravados(/INSERT INTO fin\.mv_caixa/)[0].repl).toMatchObject({ tipo: 'D', especie: 'D', valor: 100 });
		expect(falso.gravados(/UPDATE fin\.ct_pagar SET DATA_PGTO/)[0].repl).toMatchObject({ data: HOJE, caixa: 50 });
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
		expect(falso.gravados(/DELETE FROM fin\.mv_conta/)).toHaveLength(1);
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
		expect(falso.gravados(/UPDATE fin\.ct_pagar SET DATA_PGTO/)[0].repl).toMatchObject({ data: '2026-11-01', valor: 3.5 });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)[0].repl).toMatchObject({ tipo: 'D', conciliado: 'S', conciliacao: '2026-11-01' });
		expect(falso.gravados(/UPDATE fin\.ct_mvto/)).toHaveLength(2);
		expect(falso.gravados(/INSERT INTO fin\.contas_mvtos/)[0].repl).toMatchObject({ tipo: 'P', codBaixa: 777 });
		expect(logs.map((l) => l[0])).toEqual(['1', '5']);
	});

	test('baixarPelaConta (extrato OFX) não mexe no saldo da conta e mantém COD_BAIXA 0', async () => {
		await baixa.baixarPelaConta(null, { tipo: 'P', codigo: 30, baixar: false, novoLancamento: { conta: 4, tipo: 'D', valor: 50, historico: 'x', data: '2026-11-01', conciliacao: '2026-11-02' } });
		expect(falso.gravados(/UPDATE fin\.ct_mvto/)).toHaveLength(0);
		expect(falso.gravados(/INSERT INTO fin\.contas_mvtos/)[0].repl).toMatchObject({ titulo: 30, codBaixa: 0 });
		expect(falso.gravados(/UPDATE fin\.ct_pagar/)).toHaveLength(0);
	});
});
