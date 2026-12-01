/*
 * Cartões corporativos (services/financeiro/cartao_corporativo e services/financeiro/baixa/cartao_corporativo.js), sem
 * banco (test/financeiro/banco_falso.js): compra parcelada na fatura certa, limite (avisa/bloqueia), 422, captura dos
 * títulos com o tipo de pagamento do cartão (nota de entrada), fechar (comprovante, títulos mexidos, agrupamento com
 * estorno como desconto e rateio), reabrir, encargos/estorno avulsos, pagamento total e parcial com o saldo levado,
 * estorno do pagamento, trava da baixa avulsa, alçada no pagamento e a baixa parcial que divide o rateio.
 * Rodar: npx jest test/financeiro/cartao_corporativo_servico.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), comTravaCodBaixa: (trabalho) => trabalho(), proximoCodigoBaixa: async () => 777,
		agora: () => ({ data: '2026-11-15', hora: '10:00:00' }),
		__falso: falso,
	};
});
jest.mock('../../services/financeiro/alcada/motor', () => ({
	bloqueioDoTitulo: jest.fn(async () => null), comMotor: jest.fn(async (t, rotina) => rotina()), herdarAutorizacao: jest.fn(async () => {}),
}));
jest.mock('../../services/financeiro/agrupamento', () => {
	const real = jest.requireActual('../../services/financeiro/agrupamento');
	return { ...real, comTrava: (tipo, trabalho) => trabalho(), agruparPagarCartao: jest.fn(async () => ({ grupo: 77, codigo: 500, total: 0 })), cancelarNaTransacao: jest.fn(async () => ({})) };
});

const b = require('../../services/financeiro/baixa/banco');
const alcada = require('../../services/financeiro/alcada/motor');
const agrupamento = require('../../services/financeiro/agrupamento');
const baixa = require('../../services/financeiro/baixa');
const titulo = require('../../services/financeiro/baixa/titulo');
const baixaCartao = require('../../services/financeiro/baixa/cartao_corporativo');
const servico = require('../../services/financeiro/cartao_corporativo');

const falso = b.__falso;
const cartaoBase = (x = {}) => ({
	id: 1, filial: 1, descricao: 'Visa Teste', emissor: 90, final: '1234', bandeira: 'Visa', limite: 1000, dia_fechamento: 3, dia_vencimento: 10,
	conta: 4, tipo_pagamento: 8, plano_compras: 26, centro_custo: 0, plano_juros: 37, plano_iof: 36, plano_multa: 37, plano_tarifa: 36,
	comprovante_obrigatorio: 'N', limite_acao: 'A', data_inicio: '2026-01-01', ativo: 'S', observacao: '', ...x,
});

/** Banco falso com cartão, cadastros válidos e faturas criadas sob demanda (id = 100 + ordem; situação por competência). */
function cenario({ cartao = cartaoBase(), usado = { abertas: 0, fechadas: 0 }, fechadas = [] } = {}) {
	falso.limpar();
	const faturas = new Map();
	const fatura = (comp) => {
		if (!faturas.has(comp)) {
			const d = servico.calendario.datasDaFatura(cartao, comp);
			faturas.set(comp, { id: 100 + faturas.size, cartao: cartao.id, competencia: comp, inicio: d.inicio, fechamento: d.fechamento, vencimento: d.vencimento, situacao_gravada: fechadas.includes(comp) ? 'F' : 'A' });
		}
		return faturas.get(comp);
	};
	falso.quando(/FROM fin\.cartao_corporativo c WHERE c\.ID = :id/, () => [{ ...cartao }]);
	falso.quando(/FROM (pub\.cad_forn|pri\.plano_financeiro|pri\.centro_custo|pub\.projeto|pri\.empresas|pub\.cad_vend)/, [{ x: 1 }]);
	falso.quando(/SELECT SITUACAO AS s FROM fin\.cartao_fatura WHERE CARTAO_ID/, (r) => (fechadas.includes(r.comp) ? [{ s: 'F' }] : []));
	falso.quando(/AS abertas,/, [usado]);
	falso.quando(/FROM fin\.cartao_fatura f WHERE f\.CARTAO_ID = :c AND f\.COMPETENCIA = :comp FOR UPDATE/, (r) => [fatura(r.comp)]);
	return { faturas, fatura };
}

beforeEach(() => jest.clearAllMocks());

describe('compras', () => {
	test('compra parcelada: cada parcela é um título em aberto na fatura certa, com o vencimento dela', async () => {
		cenario();
		const r = await servico.compras.lancar({ cartao: 1, data: '2026-11-20', valor: 100, parcelas: 3, descricao: 'Material', plano: 26, fornecedor: 24 }, { usuario: 5 });
		const titulos = falso.gravados(/INSERT INTO fin\.ct_pagar/);
		expect(titulos.map((g) => g.repl.vencimento)).toEqual(['2026-12-10', '2027-01-10', '2027-02-10']);
		expect(titulos.map((g) => g.repl.valor)).toEqual([33.33, 33.33, 33.34]);
		expect(titulos[0].repl).toMatchObject({ filial: 1, fornecedor: 24, plano: 26, tipo: 8, competencia: '11/2026' });
		titulos.forEach((g) => expect(g.sql).not.toMatch(/VALOR_PAGO|DATA_PGTO|COD_CAIXA/));
		const itens = falso.gravados(/INSERT INTO fin\.cartao_fatura_item/);
		expect(itens.map((g) => [g.repl.tipo, g.repl.parcela, g.repl.parcelas])).toEqual([['parcela', 1, 3], ['parcela', 2, 3], ['parcela', 3, 3]]);
		expect(r.avisos).toEqual([]);
	});

	test('parcela com data de fatura já fechada entra na próxima aberta', async () => {
		const { faturas } = cenario({ fechadas: ['2026-12'] });
		await servico.compras.lancar({ cartao: 1, data: '2026-11-20', valor: 50, parcelas: 1, descricao: 'Atrasada', plano: 26 });
		const [t] = falso.gravados(/INSERT INTO fin\.ct_pagar/);
		expect(t.repl.vencimento).toBe('2027-01-10');
		expect(faturas.get('2027-01').situacao_gravada).toBe('A');
	});

	test('acima do limite: só avisa no cartão que avisa; 409 e nada gravado no que bloqueia', async () => {
		cenario({ usado: { abertas: 900, fechadas: 0 } });
		const r = await servico.compras.lancar({ cartao: 1, data: '2026-11-20', valor: 150, descricao: 'Grande', plano: 26 });
		expect(r.avisos.join(' ')).toMatch(/passa do limite disponível do cartão \(R\$ 100,00\)/);

		cenario({ cartao: cartaoBase({ limite_acao: 'B' }), usado: { abertas: 900, fechadas: 0 } });
		await expect(servico.compras.lancar({ cartao: 1, data: '2026-11-20', valor: 150, descricao: 'Grande', plano: 26 }))
			.rejects.toMatchObject({ status: 409 });
		expect(falso.gravados(/INSERT/)).toHaveLength(0);
	});

	test('dados inválidos: 422 com todos os problemas e nada gravado', async () => {
		cenario();
		await expect(servico.compras.lancar({ cartao: 1, valor: 0, parcelas: 30 })).rejects.toMatchObject({
			status: 422, detalhes: expect.arrayContaining(['Informe a data da compra.', 'Descreva a compra (o que foi comprado).', 'O número de parcelas vai de 1 a 24.', 'Escolha o plano financeiro da compra.']),
		});
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('sem a função 10 o portador da compra é o próprio usuário (422)', async () => {
		cenario();
		await expect(servico.compras.lancar({ cartao: 1, portador: 2, data: '2026-11-20', valor: 10, descricao: 'X', plano: 26 }, { podeTodos: false, portadoresDoUsuario: [5] }))
			.rejects.toMatchObject({ status: 422 });
	});
});

describe('nota de entrada pelo tipo de pagamento (captura)', () => {
	test('títulos da nota com o tipo do cartão viram compra parcelada nas faturas certas, com o vencimento delas', async () => {
		const { faturas } = cenario();
		const titulos = [
			{ titulo: 61, fornecedor: 14, valor: 60, nota: 900, parcela: 1, vencimento: '2026-12-20', lancamento: '2026-11-21', plano: 13, centro: 0, projeto: 0, documento: '1/2', cartao: 1, data_nota: '2026-11-20', numero_nf: 5544 },
			{ titulo: 62, fornecedor: 14, valor: 40, nota: 900, parcela: 2, vencimento: '2027-01-20', lancamento: '2026-11-21', plano: 13, centro: 0, projeto: 0, documento: '2/2', cartao: 1, data_nota: '2026-11-20', numero_nf: 5544 },
		];
		falso.quando(/JOIN fin\.cartao_corporativo cc ON cc\.TIPO_PAGAMENTO_ID = p\.TIPO_PAGAMENTO/, titulos);
		falso.quando(/SELECT p\.CODIGO AS titulo FROM fin\.ct_pagar p LEFT JOIN fin\.cartao_fatura_item i/, [{ titulo: 61 }, { titulo: 62 }]);
		const criadas = await servico.compras.capturar();
		expect(criadas).toEqual([expect.objectContaining({ titulos: [61, 62], valor: 100, data: '2026-11-20' })]);
		const [compra] = falso.gravados(/INSERT INTO fin\.cartao_compra /);
		expect(compra.sql).toMatch(/'N', :nota/);
		expect(compra.repl).toMatchObject({ nota: 900, parcelas: 2, descricao: 'Nota de entrada 5544' });
		const venc = falso.gravados(/UPDATE fin\.ct_pagar SET VENCIMENTO/);
		expect(venc.map((g) => [g.repl.c, g.repl.venc])).toEqual([[61, faturas.get('2026-12').vencimento], [62, faturas.get('2027-01').vencimento]]);
		expect(falso.gravados(/INSERT INTO fin\.cartao_fatura_item/).map((g) => g.repl.titulo)).toEqual([61, 62]);
	});

	test('título já capturado (ou baixado) no meio do caminho não duplica', async () => {
		cenario();
		falso.quando(/JOIN fin\.cartao_corporativo cc ON cc\.TIPO_PAGAMENTO_ID = p\.TIPO_PAGAMENTO/, [{ titulo: 61, valor: 10, nota: 0, cartao: 1, lancamento: '2026-11-20' }]);
		falso.quando(/SELECT p\.CODIGO AS titulo FROM fin\.ct_pagar p LEFT JOIN fin\.cartao_fatura_item i/, []);
		expect(await servico.compras.capturar()).toEqual([]);
		expect(falso.gravados(/INSERT/)).toHaveLength(0);
	});
});

/** Fatura e itens no banco falso para fechar/reabrir/pagar. */
function faturaNoBanco({ situacao = 'A', itens = [], tituloFatura = null, cartao = cartaoBase(), saldoTitulo = null, grupo = null, seguinteFechada = false } = {}) {
	const { fatura } = cenario({ cartao, fechadas: seguinteFechada ? ['2026-12'] : [] });
	const f = { id: 10, cartao: 1, competencia: '2026-11', inicio: '2026-10-04', fechamento: '2026-11-03', vencimento: '2026-11-10', situacao_gravada: situacao, titulo: tituloFatura ? tituloFatura.codigo : null, grupo, valor_total: 150, saldo_levado: saldoTitulo ? 40 : 0, saldo_titulo: saldoTitulo };
	falso.quando(/FROM fin\.cartao_fatura f WHERE f\.ID = :id/, [f]);
	falso.quando(/FROM fin\.cartao_fatura_item i\s+LEFT JOIN fin\.cartao_compra x/, itens);
	falso.quando(/FROM fin\.ct_pagar WHERE CODIGO = :c`?/, tituloFatura ? [tituloFatura] : []);
	falso.quando(/FROM fin\.ct_pagar\s+WHERE CODIGO IN \(:lista\) FOR UPDATE/, (r) => r.lista.map((c) => ({ codigo: c, pago: 0, agrup: 0 })));
	falso.quando(/FROM fin\.ct_pagar WHERE CODIGO IN \(:lista\)$/m, (r) => r.lista.map((c) => ({ codigo: c, valor: itens.find((i) => i.titulo === c).valor, plano: itens.find((i) => i.titulo === c).plano, centro: 0, projeto: 0, atividade: 0 })));
	return { f, fatura };
}
const item = (x) => ({ id: x.titulo || 99, compra: 1, tipo: 'compra', valor: 0, data: '2026-10-10', descricao: 'Item', portador: null, plano: 26, origem: 'M', comprovantes: 1, ...x });

describe('fechar e reabrir', () => {
	test('fecha: título único pelo agrupamento, estorno como desconto e rateio pelo plano de cada item', async () => {
		faturaNoBanco({ itens: [item({ titulo: 1, valor: 100, plano: 29 }), item({ titulo: 2, valor: 50, plano: 33 }), item({ id: 3, titulo: null, tipo: 'estorno', valor: -20, plano: 33 })] });
		falso.quando(/JOIN fin\.cartao_corporativo cc ON cc\.TIPO_PAGAMENTO_ID/, []);
		const r = await servico.faturas.fechar(10, { usuario: 5 });
		const chamada = agrupamento.agruparPagarCartao.mock.calls[0][1];
		expect(chamada.origens).toEqual([1, 2]);
		expect(chamada.desconto).toBe(20);
		expect(chamada.rateio.map((l) => [l.plano, l.valor])).toEqual([[29, 100], [33, 30]]);
		expect(chamada.dados).toMatchObject({ filial: 1, fornecedor: 90, vencimento: '2026-11-10', competencia: '11/2026', documento: 'FAT 1234 11/2026' });
		const [up] = falso.gravados(/UPDATE fin\.cartao_fatura SET SITUACAO = 'F'/);
		expect(up.repl).toMatchObject({ titulo: 500, grupo: 77, total: 130 });
		expect(r.titulo).toBe(500);
	});

	test('comprovante obrigatório: compra sem comprovante impede o fechamento (409 com a lista)', async () => {
		faturaNoBanco({ cartao: cartaoBase({ comprovante_obrigatorio: 'S' }), itens: [item({ titulo: 1, compra: 7, valor: 100, comprovantes: 0, descricao: 'Hotel' })] });
		falso.quando(/JOIN fin\.cartao_corporativo cc ON cc\.TIPO_PAGAMENTO_ID/, []);
		await expect(servico.faturas.fechar(10)).rejects.toMatchObject({ status: 409, detalhes: [expect.stringMatching(/Compra 7 \(Hotel.*sem comprovante/)] });
		expect(agrupamento.agruparPagarCartao).not.toHaveBeenCalled();
	});

	test('título de item baixado no contas a pagar impede o fechamento', async () => {
		faturaNoBanco({ itens: [item({ titulo: 1, valor: 100 })] });
		falso.quando(/JOIN fin\.cartao_corporativo cc ON cc\.TIPO_PAGAMENTO_ID/, []);
		falso.quando(/FROM fin\.ct_pagar\s+WHERE CODIGO IN \(:lista\) FOR UPDATE/, [{ codigo: 1, pago: 100, agrup: 0 }]);
		await expect(servico.faturas.fechar(10)).rejects.toMatchObject({ status: 409, detalhes: ['Título 1: já baixado no contas a pagar.'] });
	});

	test('fatura já fechada não fecha de novo; reabrir com pagamento: 409; sem pagamento desfaz o agrupamento', async () => {
		faturaNoBanco({ situacao: 'F', tituloFatura: { codigo: 500, valor: 150, valor_pago: 60, data_pagamento: '2026-11-10' }, grupo: 77 });
		await expect(servico.faturas.fechar(10)).rejects.toMatchObject({ status: 409 });
		await expect(servico.faturas.reabrir(10)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/estorne o pagamento/) });

		faturaNoBanco({ situacao: 'F', tituloFatura: { codigo: 500, valor: 150, valor_pago: 0 }, grupo: 77 });
		await servico.faturas.reabrir(10);
		expect(agrupamento.cancelarNaTransacao).toHaveBeenCalledWith('T', 'P', 77);
		expect(falso.gravados(/UPDATE fin\.cartao_fatura SET SITUACAO = 'A', TITULO_ID = NULL/)).toHaveLength(1);
	});
});

describe('encargos, tarifas e estornos', () => {
	test('encargo vira título do emissor com o plano do cartão; estorno é item negativo sem título; fatura fechada: 409', async () => {
		faturaNoBanco();
		await servico.faturas.lancarAvulso(10, { tipo: 'encargo', encargo: 'juros', valor: 38.74, data: '2026-11-12' });
		const [t] = falso.gravados(/INSERT INTO fin\.ct_pagar/);
		expect(t.repl).toMatchObject({ fornecedor: 90, valor: 38.74, plano: 37, vencimento: '2026-11-10' });
		expect(falso.gravados(/INSERT INTO fin\.cartao_fatura_item/)[0].repl).toMatchObject({ tipo: 'encargo', encargo: 'juros', valor: 38.74 });

		faturaNoBanco();
		await servico.faturas.lancarAvulso(10, { tipo: 'estorno', valor: 45, descricao: 'Devolução' });
		expect(falso.gravados(/INSERT INTO fin\.ct_pagar/)).toHaveLength(0);
		expect(falso.gravados(/INSERT INTO fin\.cartao_fatura_item/)[0].repl).toMatchObject({ tipo: 'estorno', valor: -45, titulo: null });

		faturaNoBanco({ situacao: 'F' });
		await expect(servico.faturas.lancarAvulso(10, { tipo: 'tarifa', valor: 10 })).rejects.toMatchObject({ status: 409 });
		await expect(servico.faturas.lancarAvulso(10, { tipo: 'encargo', encargo: 'x', valor: 0 })).rejects.toMatchObject({ status: 422 });
	});
});

describe('pagamento da fatura', () => {
	test('parcial: o restante vira o saldo anterior da fatura seguinte (vencimento dela)', async () => {
		faturaNoBanco({ situacao: 'F', tituloFatura: { codigo: 500, valor: 100, valor_pago: 0 } });
		const pagar = jest.spyOn(baixa.cartaoCorporativo, 'pagarFatura').mockResolvedValue({
			parcial: { novo: 900, restante: 40, vencimento: '2026-12-10', valor_original: 60 }, conta: { codigo: 4, nome: 'BB' }, depois: { valor_pago: 60 },
		});
		const r = await servico.faturas.pagar(10, { conta: 4, data: '2026-11-10', valor: 60 });
		expect(pagar.mock.calls[0][1]).toMatchObject({ titulo: 500, conta: 4, valor: 60, vencimentoRestante: '2026-12-10' });
		const [saldo] = falso.gravados(/INSERT INTO fin\.cartao_fatura_item .*'saldo'/s);
		expect(saldo.repl).toMatchObject({ titulo: 900, valor: 40, descricao: 'Saldo da fatura 11/2026' });
		expect(falso.gravados(/UPDATE fin\.cartao_fatura SET SALDO_LEVADO = :saldo/)[0].repl).toMatchObject({ saldo: 40, titulo: 900, id: 10 });
		expect(r.pagamento.fatura_seguinte.competencia).toBe('2026-12');
		pagar.mockRestore();
	});

	test('total: nada vai para a fatura seguinte; aberta ou sem título: 409', async () => {
		faturaNoBanco({ situacao: 'F', tituloFatura: { codigo: 500, valor: 100, valor_pago: 0 } });
		const pagar = jest.spyOn(baixa.cartaoCorporativo, 'pagarFatura').mockResolvedValue({ parcial: null, conta: { codigo: 4, nome: 'BB' }, depois: { valor_pago: 100 } });
		await servico.faturas.pagar(10, { conta: 4, data: '2026-11-10', valor: 100 });
		expect(falso.gravados(/'saldo'/)).toHaveLength(0);
		pagar.mockRestore();
		faturaNoBanco({ situacao: 'A' });
		await expect(servico.faturas.pagar(10, { valor: 1 })).rejects.toMatchObject({ status: 409, message: 'Feche a fatura antes de pagar.' });
	});

	test('estorno do parcial: saldo em fatura seguinte fechada impede (409); aberta, o item sai e o restante volta', async () => {
		faturaNoBanco({ situacao: 'F', tituloFatura: { codigo: 500, valor: 60, valor_pago: 60 }, saldoTitulo: 900 });
		falso.quando(/WHERE i\.TITULO_ID = :titulo/, [{ id: 33, situacao: 'F', competencia: '2026-12' }]);
		await expect(servico.faturas.estornar(10)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/12\/2026, que já foi fechada/) });

		faturaNoBanco({ situacao: 'F', tituloFatura: { codigo: 500, valor: 60, valor_pago: 60 }, saldoTitulo: 900 });
		falso.quando(/WHERE i\.TITULO_ID = :titulo/, [{ id: 33, situacao: 'A', competencia: '2026-12' }]);
		const est = jest.spyOn(baixa.cartaoCorporativo, 'estornarFatura').mockResolvedValue({});
		await servico.faturas.estornar(10);
		expect(falso.gravados(/DELETE FROM fin\.cartao_fatura_item WHERE ID = :id/)[0].repl).toEqual({ id: 33 });
		expect(est).toHaveBeenCalledWith('T', { titulo: 500, restante: 900 });
		est.mockRestore();
	});
});

describe('baixa da fatura no serviço único', () => {
	const tituloFatura = (x = {}) => ({ codigo: 500, filial: 1, documento: 'FAT', pessoa: 90, valor: 100, valor_pago: 0, data_pagamento: '0000-00-00', desconto: 0, juros: 0, multa: 0, acrescimo: 0, plano: 29, centro: 0, agrup_destino: 0, agrup_origem: 77, vencimento: '2026-12-10', ...x });
	const preparar = (t) => {
		falso.limpar();
		falso.quando(/FROM fin\.ct_pagar WHERE CODIGO = :codigo/, [{ ...t }]);
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO|FROM fin\.ct_mvto\b/, (r) => [{ codigo: Number(r.conta || r.codigo || 4), nome: Number(r.conta || r.codigo) === 1 ? 'Caixa' : 'BB', tipo: Number(r.conta || r.codigo) === 1 ? 'C' : 'B' }]);
	};

	test('total: lança o débito na conta, liga a baixa e grava o pago; antes do vencimento é antecipado', async () => {
		preparar(tituloFatura());
		const r = await baixaCartao.pagarFatura('T', { titulo: 500, conta: 4, data: '2026-11-15', valor: 100 });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)[0].repl).toMatchObject({ tipo: 'D', valor: 100, conta: 4 });
		expect(falso.gravados(/INSERT INTO fin\.contas_mvtos/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE fin\.ct_pagar SET DATA_PGTO/)[0].repl).toMatchObject({ valor: 100, data: '2026-11-15' });
		expect(r).toMatchObject({ parcial: null, antecipado: true });
	});

	test('parcial divide o título (com o rateio) pela regra do desktop', async () => {
		preparar(tituloFatura());
		const dividir = jest.spyOn(titulo, 'dividirParcial').mockResolvedValue({ novo: 901, restante: 40, vencimento: '2026-12-10', valor_original: 60 });
		const r = await baixaCartao.pagarFatura('T', { titulo: 500, conta: 4, data: '2026-11-15', valor: 60, vencimentoRestante: '2026-12-10' });
		expect(dividir).toHaveBeenCalledWith('T', 'P', expect.objectContaining({ codigo: 500 }), { pago: 60, vencimentoRestante: '2026-12-10', cartao: true });
		expect(r.parcial.novo).toBe(901);
		dividir.mockRestore();
	});

	test('alçada: título da fatura sem autorização não é pago (409); conta caixa e valor acima: 422', async () => {
		preparar(tituloFatura());
		alcada.bloqueioDoTitulo.mockResolvedValueOnce({ situacao: 'A', mensagem: 'O título a pagar 500 está aguardando aprovação por alçada.' });
		await expect(baixaCartao.pagarFatura('T', { titulo: 500, conta: 4, data: '2026-11-15', valor: 100 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/alçada/) });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)).toHaveLength(0);
		await expect(baixaCartao.pagarFatura('T', { titulo: 500, conta: 1, data: '2026-11-15', valor: 100 })).rejects.toMatchObject({ status: 422 });
		await expect(baixaCartao.pagarFatura('T', { titulo: 500, conta: 4, data: '2026-11-15', valor: 150 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/maior que o da fatura/) });
	});

	test('dividirParcial do cartão: só o título de uma fatura; o rateio é dividido somando exato', async () => {
		falso.limpar();
		falso.quando(/SELECT ID AS id FROM fin\.cartao_fatura WHERE TITULO_ID = :c/, []);
		await expect(titulo.dividirParcial('T', 'P', tituloFatura(), { pago: 60, cartao: true })).rejects.toMatchObject({ status: 409 });

		falso.limpar();
		falso.quando(/SELECT ID AS id FROM fin\.cartao_fatura WHERE TITULO_ID = :c/, [{ id: 10 }]);
		falso.quando(/COUNT\(\*\) AS qtd FROM fin\.ct_rateio/, [{ qtd: 2 }]);
		falso.quando(/COLUMN_NAME AS c FROM information_schema/, [{ c: 'CODIGO' }, { c: 'VALOR' }, { c: 'VENCIMENTO' }]);
		falso.quando(/SELECT ID AS id, PERCENTUAL AS percentual FROM fin\.ct_rateio/, [{ id: 1, percentual: 66.667 }, { id: 2, percentual: 33.333 }]);
		const r = await titulo.dividirParcial('T', 'P', tituloFatura(), { pago: 60, vencimentoRestante: '2026-12-10', cartao: true });
		expect(r).toMatchObject({ restante: 40, valor_original: 60 });
		const copias = falso.gravados(/INSERT INTO fin\.ct_rateio/);
		expect(copias.map((g) => g.repl.valor).reduce((s, v) => s + v, 0)).toBeCloseTo(40, 2);
		const originais = falso.gravados(/UPDATE fin\.ct_rateio SET VALOR = :valor/);
		expect(originais.map((g) => g.repl.valor).reduce((s, v) => s + v, 0)).toBeCloseTo(60, 2);
		expect(alcada.herdarAutorizacao).toHaveBeenCalledWith(500, expect.any(Number), 'T');
	});
});

describe('trava da baixa avulsa', () => {
	test('compra/parcela/encargo/saldo de cartão só é paga pela fatura (409); banco sem as tabelas segue', async () => {
		falso.limpar();
		falso.quando(/FROM fin\.cartao_fatura_item i JOIN fin\.cartao_fatura f/, [{ titulo: 333, tipo: 'compra', competencia: '2026-12', cartao: 'Visa Teste' }]);
		await expect(baixaCartao.conferirAvulsa('P', [333], 'T')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/O título a pagar 333 é compra do cartão corporativo Visa Teste \(fatura 12\/2026\)/) });
		await expect(baixaCartao.conferirAvulsa('R', [333], 'T')).resolves.toBeUndefined();

		falso.limpar();
		falso.quando(/FROM fin\.cartao_fatura_item i JOIN fin\.cartao_fatura f/, () => { throw new Error("Table 'fin.cartao_fatura_item' doesn't exist"); });
		await expect(baixaCartao.conferirAvulsa('P', [333], 'T')).resolves.toBeUndefined();
	});

	test('a baixa da tela recusa o título de compra do cartão', async () => {
		falso.limpar();
		falso.quando(/FROM fin\.ct_pagar WHERE CODIGO = :codigo/, [{ codigo: 333, filial: 1, valor: 10, valor_pago: 0, data_pagamento: '0000-00-00', desconto: 0, juros: 0, multa: 0, acrescimo: 0, agrup_destino: 0, agrup_origem: 0, aceite: 'S' }]);
		falso.quando(/FROM fin\.cartao_fatura_item i JOIN fin\.cartao_fatura f/, [{ titulo: 333, tipo: 'parcela', competencia: '2026-12', cartao: 'Visa Teste' }]);
		await expect(baixa.baixar({ tipo: 'P', titulos: [333], conta: 4 }, { usuario: 1 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/parcela de compra do cartão corporativo/) });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)).toHaveLength(0);
	});
});

describe('conferência e rateio da fatura', () => {
	test('montarRateio usa o rateio do título quando houver (saldo anterior) e abate o estorno do mesmo plano', async () => {
		falso.limpar();
		falso.quando(/FROM fin\.ct_pagar WHERE CODIGO IN \(:lista\)/, [
			{ codigo: 1, valor: 100, plano: 29, centro: 0, projeto: 0, atividade: 0 },
			{ codigo: 2, valor: 40, plano: 0, centro: 0, projeto: 0, atividade: 0 },
		]);
		falso.quando(/FROM fin\.ct_rateio WHERE PAGAR_ID IN \(:lista\)/, [
			{ titulo: 2, plano: 33, centro: 0, projeto: 0, atividade: 0, valor: 30, percentual: 75 },
			{ titulo: 2, plano: 26, centro: 0, projeto: 0, atividade: 0, valor: 10, percentual: 25 },
		]);
		const linhas = await servico.faturas.montarRateio('T', [1, 2], [{ valor: -5, plano: 26 }]);
		expect(linhas.map((l) => [l.plano, l.valor])).toEqual([[29, 100], [33, 30], [26, 5]]);
		expect(servico.faturas.fecharRateio(linhas, 135.01)[0].valor).toBe(100.01);
	});
});
