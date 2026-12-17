/*
 * Testes da baixa de recebimentos com todas as espécies (services/financeiro/baixa/receber.js e os módulos de crédito,
 * cheque, cartão e juros), sem banco: formas e rateio, caixa e conta, cheques, cartões, crédito do cliente, troco,
 * parcial, permissões e o estorno com as recusas do desktop. Banco falso: test/financeiro/banco_falso.js.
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
const receber = require('../../services/financeiro/baixa/receber');
const juros = require('../../services/financeiro/baixa/juros');
const cartao = require('../../services/financeiro/baixa/cartao');

const falso = b.__falso;
const HOJE = b.agora().data;
const TODAS = { '102.17': true, '102.22': true, '102.24': true, '102.25': true, '102.37': true };
const titulo = (x = {}) => ({
	codigo: 10, filial: 1, documento: 'NF 123-1', pessoa: 55, valor: 100, valor_pago: 0, data_pagamento: '0000-00-00', desconto: 0, juros: 0, multa: 0,
	acrescimo: 0, plano: 12, centro: 3, cod_caixa: 0, agrup_destino: 0, agrup_origem: 0, tipo_recebimento: 1, liberado: 'S', vendedor: 7, projeto: null, atividade: null,
	chave_mvto: 0, vencimento: HOJE, ...x,
});
const sessao = { id: 50, caixa: 3, caixa_nome: 'Caixa da loja', filial: 1, situacao: 'A' };

function cenario({ titulos = [titulo()], caixa = true, params = {}, cliente = null, extras = {}, cartoes = [], regra = {} } = {}) {
	falso.quando(/FROM fin\.ct_receb WHERE CODIGO = :codigo/, (r) => titulos.filter((t) => t.codigo === Number(r.codigo)).map((t) => ({ ...t })));
	falso.quando(/FROM fin\.ct_receb R LEFT JOIN pub\.cad_clie/, () => titulos.map((t) => ({ codigo: t.codigo, cliente: t.pessoa, cliente_nome: 'Cliente Teste', antecipado: 'N', cartoes: 0, ...(extras[t.codigo] || {}) })));
	falso.quando(/WHERE MC\.COD_VEND = :usuario AND MC\.STATUS = 'A'/, caixa ? [sessao] : []);
	falso.quando(/CAMPO_CREDITO_BAIXA_RECEBER/, [{ campo_credito: 'C', credito_outro_cliente: 'N', atual_data_receb: 'N', desc_max: 10, conciliacao_baixa: 'N', empresa_cheque: 'N', tipo_comissao: 'P', liberacao_comissao: 'AP', ...params }]);
	falso.quando(/FROM pri\.empresas WHERE FILIAL IN/, [{ filial: 1, bloq_cred_cli: params.bloq_cred_cli || 'N', doc_obrigatorio: 'N' }]);
	falso.quando(/FROM fin\.tip_rece WHERE CODIGO IN/, [{ codigo: 1, nome: 'Boleto', juros: 0, multa: 0, carencia: 0, tipo_juros: 'S', uteis: 'N', movimento_conta: 'S', antecipado: 'N', plano_juros: 0, plano_multa: 0, plano_desconto: 0, ...regra }]);
	falso.quando(/FROM pub\.cad_clie WHERE CODIGO = :cliente/, (r) => (cliente && Number(r.cliente) === cliente.codigo ? [{ ...cliente }] : []));
	falso.quando(/FROM fin\.ct_cartao CC LEFT JOIN fin\.ct_mvto M ON M\.CODIGO = CC\.CONTA WHERE CC\.CODIGO = :codigo/, (r) => cartoes.filter((c) => c.codigo === Number(r.codigo)));
	falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, (r) => [{ codigo: Number(r.conta), nome: 'Banco', tipo: 'B', filial: 1, ativa: 'S' }]);
	falso.quando(/IFNULL\(PIX, 'N'\) AS pix/, (r) => [{ codigo: Number(r.codigo), nome: 'Banco Pix', tipo: 'B', filial: 1, pix: 'S', plano_pix: 30, centro_pix: 1 }]);
}

beforeEach(() => falso.limpar());

describe('regras sem banco', () => {
	test('rateio por título: a última parte leva os centavos', () => {
		expect(receber.ratear(100, [1, 1, 1])).toEqual([33.33, 33.33, 33.34]);
		expect(receber.ratear(0, [1, 2])).toEqual([0, 0]);
	});

	test('juros simples e capitalizado, multa e carência (UCalculadorJuros / UCalculadorMulta)', () => {
		const t = { valor: 1000, vencimento: '2026-10-01' };
		expect(juros.calcular(t, { juros: 0.1, multa: 2, carencia: 0, tipo_juros: 'S' }, '2026-10-11')).toMatchObject({ dias_atraso: 10, juros: 10, multa: 20 });
		expect(juros.calcular(t, { juros: 1, multa: 0, carencia: 0, tipo_juros: 'C' }, '2026-10-03')).toMatchObject({ juros: 20.1 });
		expect(juros.calcular(t, { juros: 0.1, multa: 2, carencia: 10, tipo_juros: 'S' }, '2026-10-11')).toMatchObject({ juros: 0, multa: 0 });
		expect(juros.calcular(t, { juros: 0.1, multa: 2 }, '2026-09-30')).toMatchObject({ dias_atraso: 0, juros: 0, multa: 0 });
	});

	test('recebíveis do cartão: débito, crédito administradora e crédito loja parcelado', () => {
		const base = { conta: 4, cartao: 1, taxa: 3, intervalo: 30 };
		expect(cartao.parcelas({ ...base, tipo: 'D', financiamento: '' }, { valor: 100, quantidade: 1, data: '2026-11-04' })).toEqual([{ parcela: 1, vencimento: '2026-11-05', bruto: 100, liquido: 97, taxa: 3 }]);
		expect(cartao.parcelas({ ...base, tipo: 'C', financiamento: 'A' }, { valor: 100, quantidade: 3, data: '2026-11-04' })).toHaveLength(1);
		const loja = cartao.parcelas({ ...base, tipo: 'C', financiamento: 'L' }, { valor: 100, quantidade: 3, data: '2026-11-04' });
		expect(loja.map((p) => p.bruto)).toEqual([33.33, 33.33, 33.34]);
		expect(loja.map((p) => p.vencimento)).toEqual(['2026-12-04', '2027-01-03', '2027-02-02']);
		expect(loja[0].liquido).toBeCloseTo(97 / 3, 5);
	});

	test('pedido inválido lista os problemas (422)', () => {
		try { receber.normalizar({ titulos: [], formas: { cheques: [{ valor: 0 }], pix: { valor: 10 } }, antecipar: true }); throw new Error('não recusou'); } catch (e) {
			expect(e.status).toBe(422);
			expect(e.message).toMatch(/ao menos um título.*Cheque 1: informe banco.*conta que recebe o Pix/);
		}
		expect(() => receber.normalizar({ titulos: [1], antecipar: true, formas: { credito: { valor: 5 } } })).toThrow(/Antecipar/);
	});
});

describe('baixa no caixa', () => {
	test('dinheiro + cheque + cartão parcelado + troco: lançamentos D, R, C e S, cheque bloqueado no caixa e recebíveis', async () => {
		cenario({ cartoes: [{ codigo: 9, conta: 4, cartao: 5, nome: 'Visa loja', taxa: 3, tipo: 'C', financiamento: 'L', intervalo: 30, ativo: 'S', filial: 1, integrar_conciliadora: 'N' }] });
		const r = await receber.baixar({
			titulos: [10], troco: 10,
			formas: { dinheiro: 40, cheques: [{ banco: '001', agencia: '1', conta: '2', numero: '3', valor: 40, vencimento: '2026-12-01', emitente: 'Fulano' }], cartoes: [{ cartao: 9, valor: 30, parcelas: 3 }] },
		}, { usuario: 7, permissoes: TODAS });
		expect(r).toMatchObject({ total: 100, pago: 100, troco: 10, destino: { tipo: 'caixa', sessao: 50 } });
		const mc = falso.gravados(/INSERT INTO fin\.mv_caixa/).map((g) => [g.repl.tipo, g.repl.especie, g.repl.valor]);
		expect(mc).toEqual([['C', 'D', 40], ['C', 'R', 40], ['C', 'C', 30], ['D', 'S', 10]]);
		const [ch] = falso.gravados(/INSERT INTO fin\.cheques/);
		expect(ch.repl).toMatchObject({ situacao: 'X', caixa: 50, origem: 50, cliente: 55, valor: 40 });
		expect(falso.gravados(/INSERT INTO fin\.contas_cheques/)[0].repl).toMatchObject({ titulo: 10, codBaixa: 777 });
		expect(falso.gravados(/INSERT INTO fin\.cartao_mvtos/).map((g) => g.repl.bruto)).toEqual([10, 10, 10]);
		expect(falso.gravados(/INSERT INTO fin\.contas_cartoes/)).toHaveLength(3);
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)).toHaveLength(0);
		const [up] = falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO/);
		expect(up.repl).toMatchObject({ valor: 100, caixa: 50, x_RECEBIMENTO_ANTECIPADO: 'N', x_CARTORIO: 0 });
		expect(falso.gravados(/UPDATE fin\.mov_caixa SET SALDO_DINHEIRO/)).toHaveLength(1);
	});

	test('Pix: lançamento X no caixa e crédito na conta do Pix; sem caixa é recusado', async () => {
		cenario();
		await receber.baixar({ titulos: [10], formas: { pix: { valor: 100, conta: 4 } } }, { usuario: 7, permissoes: TODAS });
		expect(falso.gravados(/INSERT INTO fin\.mv_caixa/)[0].repl).toMatchObject({ especie: 'X', pix: 4, valor: 100 });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)[0].repl).toMatchObject({ conta: 4, tipo: 'C', valor: 100 });
		falso.limpar();
		cenario({ caixa: false });
		await expect(receber.baixar({ titulos: [10], conta: 5, formas: { pix: { valor: 100, conta: 4 } } }, { usuario: 7, permissoes: TODAS })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Pix só é recebido com o caixa aberto/) });
	});

	test('crédito do cliente: usa o saldo (D, cad_clie, caixas_cred), recusa acima do disponível e sem 102.37', async () => {
		cenario({ cliente: { codigo: 55, nome: 'Cliente', credito: 80, liberado: 0 } });
		await receber.baixar({ titulos: [10], formas: { credito: { valor: 60 }, dinheiro: 40 } }, { usuario: 7, permissoes: TODAS });
		expect(falso.gravados(/INSERT INTO fin\.cred_clie/)[0].repl).toMatchObject({ cliente: 55, tipo: 'D', valor: 60 });
		expect(falso.gravados(/UPDATE pub\.cad_clie SET CREDITO = IFNULL\(CREDITO, 0\) - :valor/)).toHaveLength(1);
		expect(falso.gravados(/INSERT INTO fin\.caixas_cred/)[0].repl).toMatchObject({ titulo: 10, codBaixa: 777 });
		expect(falso.gravados(/INSERT INTO fin\.mv_caixa/).map((g) => [g.repl.tipo, g.repl.especie, g.repl.valor])).toEqual([['C', 'D', 40], ['D', 'T', 60]]);
		falso.limpar();
		cenario({ cliente: { codigo: 55, nome: 'Cliente', credito: 50, liberado: 0 } });
		await expect(receber.baixar({ titulos: [10], formas: { credito: { valor: 60 }, dinheiro: 40 } }, { usuario: 7, permissoes: TODAS })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Crédito superior ao disponível/) });
		await expect(receber.baixar({ titulos: [10], formas: { credito: { valor: 10 }, dinheiro: 90 } }, { usuario: 7, permissoes: { ...TODAS, '102.37': false } })).rejects.toMatchObject({ status: 403, detalhes: { permissao: '102.37' } });
		falso.limpar();
		cenario({ cliente: { codigo: 55, nome: 'Cliente', credito: 500, liberado: 20 }, params: { bloq_cred_cli: 'S' } });
		await expect(receber.baixar({ titulos: [10], formas: { credito: { valor: 30 }, dinheiro: 70 } }, { usuario: 7, permissoes: TODAS })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/só deixa usar o crédito liberado/) });
	});

	test('crédito de outro cliente só com o parâmetro', async () => {
		cenario({ cliente: { codigo: 99, nome: 'Outro', credito: 100, liberado: 0 } });
		await expect(receber.baixar({ titulos: [10], formas: { credito: { cliente: 99, valor: 100 } } }, { usuario: 7, permissoes: TODAS })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/próprio cliente/) });
		falso.limpar();
		cenario({ cliente: { codigo: 99, nome: 'Outro', credito: 100, liberado: 0 }, params: { credito_outro_cliente: 'S' } });
		await receber.baixar({ titulos: [10], formas: { credito: { cliente: 99, valor: 100 } } }, { usuario: 7, permissoes: TODAS });
		expect(falso.gravados(/INSERT INTO fin\.cred_clie/)[0].repl).toMatchObject({ cliente: 99, tipo: 'D' });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO/)[0].repl).toMatchObject({ x_CLIENTE_CREDITO_ID: 99 });
	});

	test('valor a mais vira crédito (102.37) ou troco; primeiro diminui o crédito usado', async () => {
		cenario({ cliente: { codigo: 55, nome: 'Cliente', credito: 100, liberado: 0 } });
		await expect(receber.baixar({ titulos: [10], formas: { dinheiro: 150 } }, { usuario: 7, permissoes: { ...TODAS, '102.37': false } })).rejects.toMatchObject({ status: 403 });
		const r = await receber.baixar({ titulos: [10], formas: { dinheiro: 150 } }, { usuario: 7, permissoes: TODAS });
		expect(r.credito_gerado).toBe(50);
		expect(falso.gravados(/INSERT INTO fin\.cred_clie/)[0].repl).toMatchObject({ tipo: 'C', valor: 50, cliente: 55 });
		expect(falso.gravados(/INSERT INTO fin\.mv_caixa/).map((g) => [g.repl.tipo, g.repl.especie, g.repl.valor])).toEqual([['C', 'D', 150], ['C', 'T', 50]]);
		falso.limpar();
		cenario({ cliente: { codigo: 55, nome: 'Cliente', credito: 100, liberado: 0 } });
		const r2 = await receber.baixar({ titulos: [10], formas: { dinheiro: 80, credito: { valor: 50 } } }, { usuario: 7, permissoes: TODAS });
		expect(r2).toMatchObject({ credito_usado: 20, credito_gerado: 0, pago: 100 });
	});

	test('troco maior que a sobra e troco sem dinheiro no caixa são recusados', async () => {
		cenario();
		await expect(receber.baixar({ titulos: [10], troco: 30, formas: { dinheiro: 110 } }, { usuario: 7, permissoes: TODAS })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/troco/) });
		await expect(receber.baixar({ titulos: [10], troco: 50, formas: { cheques: [{ banco: '1', agencia: '1', conta: '1', numero: '1', valor: 150, vencimento: '2026-12-01', emitente: 'X' }] } }, { usuario: 7, permissoes: TODAS }))
			.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Saldo em dinheiro insuficiente/) });
	});

	test('cheque já cadastrado (agência, conta e número) é recusado (409)', async () => {
		cenario();
		falso.quando(/FROM fin\.cheques WHERE TRIM\(AGENCIA\)/, [{ codigo: 3, conta: '2', numero: '3', valor: 40, vencimento: '2026-12-01' }]);
		await expect(receber.baixar({ titulos: [10], formas: { dinheiro: 60, cheques: [{ banco: '001', agencia: '1', conta: '2', numero: '3', valor: 40, vencimento: '2026-12-01', emitente: 'F' }] } }, { usuario: 7, permissoes: TODAS }))
			.rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Já existe cheque/) });
	});
});

describe('baixa na conta', () => {
	test('cheque fica em carteira (C) e não lança na conta; dinheiro com juros à parte pelo plano do tipo', async () => {
		cenario({ caixa: false, titulos: [titulo({ juros: 5 })], regra: { plano_juros: 80, centro_juros: 2 } });
		await receber.baixar({ titulos: [10], conta: 5, formas: { dinheiro: 55, cheques: [{ banco: '1', agencia: '1', conta: '1', numero: '1', valor: 50, vencimento: '2026-12-01', emitente: 'X' }] } }, { usuario: 7, permissoes: TODAS });
		expect(falso.gravados(/INSERT INTO fin\.cheques/)[0].repl).toMatchObject({ situacao: 'C', caixa: 0, origem: 5 });
		const mv = falso.gravados(/INSERT INTO fin\.mv_conta/).map((g) => [g.repl.tipo, g.repl.valor, g.repl.plano]);
		expect(mv).toEqual([['C', 5, 80], ['C', 50, 12]]);
		expect(falso.gravados(/INSERT INTO fin\.mv_caixa/)).toHaveLength(0);
	});

	test('tipo de recebimento que não movimenta conta: nada na conta', async () => {
		cenario({ caixa: false, regra: { movimento_conta: 'N' } });
		const r = await receber.baixar({ titulos: [10], conta: 5, formas: { dinheiro: 100 } }, { usuario: 7, permissoes: TODAS });
		expect(r.sem_movimento_conta).toBe(true);
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)).toHaveLength(0);
	});

	test('parcial: pede confirmação (409), só um título (422) e divide o título', async () => {
		cenario({ caixa: false });
		await expect(receber.baixar({ titulos: [10], conta: 5, formas: { dinheiro: 40 } }, { usuario: 7, permissoes: TODAS })).rejects.toMatchObject({ status: 409, detalhes: { parcial: true, falta: 60 } });
		const r = await receber.baixar({ titulos: [10], conta: 5, parcial: true, formas: { dinheiro: 40 } }, { usuario: 7, permissoes: TODAS });
		expect(r.parcial).toBe(true);
		expect(falso.gravados(/UPDATE fin\.ct_receb SET VALOR = :valor, PARCIAL = 'S'/)[0].repl).toMatchObject({ valor: 40 });
		falso.limpar();
		cenario({ caixa: false, titulos: [titulo(), titulo({ codigo: 11 })] });
		await expect(receber.baixar({ titulos: [10, 11], conta: 5, parcial: true, formas: { dinheiro: 40 } }, { usuario: 7, permissoes: TODAS })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/vários títulos/) });
	});
});

describe('permissões e recusas', () => {
	test('data (102.24), desconto (102.25 e 102.17 / DESC_MAX_RECEB) e juros (102.22)', async () => {
		cenario();
		await expect(receber.baixar({ titulos: [10], data: '2026-01-02', formas: { dinheiro: 100 } }, { usuario: 7, permissoes: { ...TODAS, '102.24': false } })).rejects.toMatchObject({ detalhes: { permissao: '102.24' } });
		await expect(receber.baixar({ titulos: [{ codigo: 10, desconto: 5 }], formas: { dinheiro: 95 } }, { usuario: 7, permissoes: { ...TODAS, '102.25': false } })).rejects.toMatchObject({ detalhes: { permissao: '102.25' } });
		await expect(receber.baixar({ titulos: [{ codigo: 10, desconto: 15 }], formas: { dinheiro: 85 } }, { usuario: 7, permissoes: { ...TODAS, '102.17': false } })).rejects.toMatchObject({ detalhes: { permissao: '102.17' } });
		await expect(receber.baixar({ titulos: [{ codigo: 10, juros: 3 }], formas: { dinheiro: 103 } }, { usuario: 7, permissoes: { ...TODAS, '102.22': false } })).rejects.toMatchObject({ detalhes: { permissao: '102.22' } });
		await receber.baixar({ titulos: [{ codigo: 10, desconto: 8 }], formas: { dinheiro: 92 } }, { usuario: 7, permissoes: { ...TODAS, '102.17': false } });
	});

	test('simular: confere tudo e não devolve baixa; as recusas são as mesmas', async () => {
		cenario();
		await expect(receber.baixar({ titulos: [10], formas: { dinheiro: 100 } }, { usuario: 7, permissoes: TODAS, simular: true })).resolves.toBeNull();
		await expect(receber.baixar({ titulos: [10], formas: { dinheiro: 60 } }, { usuario: 7, permissoes: TODAS, simular: true })).rejects.toMatchObject({ status: 409, detalhes: { parcial: true } });
	});

	test('título de venda no cartão (409)', async () => {
		cenario({ extras: { 10: { cartoes: 2 } } });
		await expect(receber.baixar({ titulos: [10], formas: { dinheiro: 100 } }, { usuario: 7, permissoes: TODAS })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/venda no cartão/) });
	});
});

describe('estorno', () => {
	const baixado = titulo({ valor_pago: 100, data_pagamento: '2026-11-04', cod_caixa: 50 });
	const base = (x = {}) => {
		cenario({ titulos: [baixado] });
		falso.quando(/SELECT GREATEST\(IFNULL\(\(SELECT MAX\(COD_BAIXA\)/, [{ cod: 0 }]);
		falso.quando(/FROM fin\.caixas_mvtos x LEFT JOIN fin\.mv_caixa m/, [{ id: 1, lancamento: 500, cod_baixa: 777, sessao: 50 }]);
		falso.quando(/FROM fin\.contas_cheques CC LEFT JOIN fin\.cheques CH/, x.cheques || []);
		falso.quando(/FROM fin\.contas_cartoes X LEFT JOIN fin\.cartao_mvtos M/, x.cartoes || []);
		falso.quando(/FROM fin\.contas_cred X LEFT JOIN fin\.cred_clie CC/, x.creditos || []);
		falso.quando(/WHERE MC\.CODIGO = :sessao/, [{ ...sessao }]);
		falso.quando(/FROM pub\.cad_clie WHERE CODIGO = :cliente/, [{ codigo: 55, nome: 'Cliente', credito: x.saldo ?? 100, liberado: 0 }]);
	};

	test('cheque fora da carteira, cartão baixado e crédito gerado já usado são recusados (409)', async () => {
		base({ cheques: [{ id: 1, titulo: 10, cheque: 3, situacao: 'D', valor: 40, numero: '9' }] });
		await expect(receber.estornar({ codigo: 10 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Depositado/) });
		falso.limpar();
		base({ cartoes: [{ id: 1, titulo: 10, mvto: 8, baixado: 'S', antecipacao: 0, conta: 4, cartao: 1, valor: 30, data_credito: '2026-12-01' }] });
		await expect(receber.estornar({ codigo: 10 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/conciliados ou antecipados/) });
		falso.limpar();
		base({ creditos: [{ tabela: 'caixas_cred', id: 1, titulo: 10, credito: 4, cliente: 55, valor: 50, tipo: 'C' }], saldo: 20 });
		await expect(receber.estornar({ codigo: 10 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/já foi usado/) });
	});

	test('desfaz caixa, cheques, cartões e crédito; o saldo do crédito volta pelo lançamento', async () => {
		base({
			cheques: [{ id: 1, titulo: 10, cheque: 3, situacao: 'X', valor: 40, numero: '9' }],
			cartoes: [{ id: 2, titulo: 10, mvto: 8, baixado: 'N', antecipacao: 0, conta: 4, cartao: 1, valor: 30 }],
			creditos: [{ tabela: 'caixas_cred', id: 5, titulo: 10, credito: 4, cliente: 55, valor: 30, tipo: 'D' }],
		});
		const previa = await receber.estornar({ codigo: 10 }, { simular: true });
		expect(previa.titulos.map((t) => t.codigo)).toEqual([10]);
		expect(falso.estado.gravacoes).toHaveLength(0);
		await receber.estornar({ codigo: 10 });
		expect(falso.gravados(/DELETE FROM fin\.mv_caixa WHERE CODIGO = :id/)).toHaveLength(1);
		expect(falso.gravados(/DELETE FROM fin\.cheques WHERE CODIGO IN/)[0].repl).toEqual({ chq: [3] });
		expect(falso.gravados(/DELETE FROM fin\.cartao_mvtos WHERE CODIGO IN/)[0].repl).toEqual({ ids: [8] });
		expect(falso.gravados(/DELETE FROM fin\.cred_clie WHERE CODIGO IN/)[0].repl).toEqual({ ids: [4] });
		expect(falso.gravados(/UPDATE pub\.cad_clie SET CREDITO = IFNULL\(CREDITO, 0\) \+ :valor/)[0].repl).toMatchObject({ valor: 30, cliente: 55 });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET VALOR_PAGO = 0, DATA_PGTO = '0000-00-00', DESCONTO = 0, JUROS = 0/)).toHaveLength(1);
	});
});

describe('título gerado por agrupamento/desmembramento', () => {
	const gerado = (x = {}) => titulo({ codigo: 10, agrup_origem: 5, ...x });
	const originador = (codigo, valor, x = {}) => ({ codigo, documento: `NF ${codigo}`, pessoa: 55, valor, valor_pago: 0, data_pagamento: '', desconto: 0, juros: 0, acrescimo: 0, chave_mvto: 700 + codigo, agrup_destino: 5, agrup_origem: 0, vencimento: '2026-10-01', parcial: 'N', ...x });
	const grupo = (origs, { segundoPago = 0, proximo = 9 } = {}) => {
		falso.quando(/FROM fin\.ct_receb WHERE AGRUP_DESTINO = :grupo ORDER BY CODIGO/, (r) => (Number(r.grupo) === 5 ? origs.map((o) => ({ ...o })) : []));
		falso.quando(/IFNULL\(MAX\(AGRUP_DESTINO\), 0\) \+ 1/, [{ grupo: proximo }]);
		falso.quando(/AGRUP_ORIGEM = :grupo AND AGRUP_DESTINO > 0 AND CODIGO <> :exceto/, [{ qtd: segundoPago }]);
	};
	const originadoresBaixados = () => falso.gravados(/UPDATE fin\.ct_receb SET VALOR = :valor, VALOR_PAGO = :pago/).map((g) => g.repl);

	test('baixa total com 3 originadores: rateio fechando no centavo, grupo novo, vínculos copiados e sem restante', async () => {
		cenario({ titulos: [gerado()] });
		grupo([originador(1, 33.33), originador(2, 33.33), originador(3, 33.34)]);
		const r = await receber.baixar({ titulos: [10], formas: { dinheiro: 100 } }, { usuario: 7, permissoes: TODAS });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET AGRUP_ORIGEM = :grupo/)[0].repl).toEqual({ grupo: 9, codigo: 10 });
		const o = originadoresBaixados();
		expect(o.map((x) => x.valor)).toEqual([33.33, 33.33, 33.34]);
		expect(o.map((x) => x.pago)).toEqual([33.33, 33.33, 33.34]);
		expect(o.every((x) => x.grupo === 9 && x.original === 100)).toBe(true);
		expect(falso.gravados(/INSERT INTO fin\.ct_receb/)).toHaveLength(0);
		expect(falso.gravados(/INSERT INTO fin\.caixas_mvtos \(CT_PAGAR_RECEB, MVTO_CAIXA, PAGAR_RECEB, COD_BAIXA\)\s+SELECT O\.CODIGO/)).toHaveLength(1);
		expect(r.titulos[0].agrupamento).toMatchObject({ grupo_antigo: 5, grupo_novo: 9 });
	});

	test('desmembramento: parte proporcional com juros e desconto rateados e títulos com o restante no grupo antigo', async () => {
		cenario({ titulos: [gerado({ valor: 50, desconto: 1, juros: 2.01 })] });
		grupo([originador(1, 10), originador(2, 20), originador(3, 30)]);
		await receber.baixar({ titulos: [10], formas: { dinheiro: 51.01 } }, { usuario: 7, permissoes: TODAS });
		const o = originadoresBaixados();
		expect(o.map((x) => x.valor)).toEqual([8.33, 16.67, 25]);
		expect(o.map((x) => x.juros)).toEqual([0.34, 0.67, 1]);
		expect(o.map((x) => x.desconto)).toEqual([0.17, 0.33, 0.5]);
		expect(r2Soma(o.map((x) => x.pago))).toBe(51.01);
		const restantes = falso.gravados(/INSERT INTO fin\.ct_receb \(FILIAL, DOCUMENTO, CLIENTE, VALOR, VENCIMENTO/).map((g) => [g.repl.codigo, g.repl.valor, g.repl.grupo]);
		expect(restantes).toEqual([[1, 1.67, 5], [2, 3.33, 5], [3, 5, 5]]);
	});

	test('regra bContinue: outro título do grupo, agrupado de novo e pago, impede os títulos de restante', async () => {
		cenario({ titulos: [gerado({ valor: 50 })] });
		grupo([originador(1, 10), originador(2, 50)], { segundoPago: 1 });
		await receber.baixar({ titulos: [10], formas: { dinheiro: 50 } }, { usuario: 7, permissoes: TODAS });
		expect(originadoresBaixados().map((x) => x.valor)).toEqual([8.33, 41.67]);
		expect(falso.gravados(/INSERT INTO fin\.ct_receb/)).toHaveLength(0);
	});

	test('baixa parcial: o título gerado se divide (restante no grupo antigo) e os originadores recebem a parte paga', async () => {
		cenario({ caixa: false, titulos: [gerado()] });
		grupo([originador(1, 60), originador(2, 40)]);
		await receber.baixar({ titulos: [10], conta: 5, parcial: true, formas: { dinheiro: 40 } }, { usuario: 7, permissoes: TODAS });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET VALOR = :valor, PARCIAL = 'S'/)[0].repl).toMatchObject({ codigo: 10, valor: 40 });
		const o = originadoresBaixados();
		expect(o.map((x) => [x.valor, x.pago])).toEqual([[24, 24], [16, 16]]);
		const restantes = falso.gravados(/INSERT INTO fin\.ct_receb \(FILIAL, DOCUMENTO, CLIENTE, VALOR, VENCIMENTO/).map((g) => [g.repl.codigo, g.repl.valor, g.repl.grupo]);
		expect(restantes).toEqual([[1, 36, 5], [2, 24, 5]]);
	});

	test('título que foi agrupado continua recusado; originador não é estornado direto', async () => {
		cenario({ titulos: [titulo({ agrup_destino: 5 })] });
		await expect(receber.baixar({ titulos: [10], formas: { dinheiro: 100 } }, { usuario: 7, permissoes: TODAS })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/agrupado ou desmembrado/) });
		falso.limpar();
		cenario({ titulos: [titulo({ agrup_destino: 9, valor_pago: 30, data_pagamento: '2026-11-04' })] });
		falso.quando(/WHERE AGRUP_ORIGEM = :g ORDER BY CODIGO LIMIT 1/, [{ codigo: 44, documento: 'AG-1' }]);
		await expect(receber.estornar({ codigo: 10 })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/título 44/) });
	});

	test('estorno do título gerado: desfaz os originadores do grupo e os vínculos deles', async () => {
		cenario({ titulos: [gerado({ agrup_origem: 9, valor_pago: 100, data_pagamento: '2026-11-04', cod_caixa: 50 })] });
		falso.quando(/SELECT GREATEST\(IFNULL\(\(SELECT MAX\(COD_BAIXA\)/, [{ cod: 0 }]);
		falso.quando(/FROM fin\.ct_receb WHERE AGRUP_DESTINO = :grupo ORDER BY CODIGO/, (r) => (Number(r.grupo) === 9 ? [originador(1, 60, { valor_pago: 60, agrup_destino: 9 }), originador(2, 40, { valor_pago: 40, agrup_destino: 9 })] : []));
		falso.quando(/FROM fin\.caixas_mvtos x LEFT JOIN fin\.mv_caixa m/, (r) => [{ id: 100 + Number(r.titulo), lancamento: 500, cod_baixa: 777, sessao: 50 }]);
		falso.quando(/WHERE MC\.CODIGO = :sessao/, [{ ...sessao }]);
		const previa = await receber.estornar({ codigo: 10 }, { simular: true });
		expect(previa.originadores.map((o) => o.codigo)).toEqual([1, 2]);
		const r = await receber.estornar({ codigo: 10 });
		expect(falso.gravados(/DELETE FROM fin\.caixas_mvtos WHERE CODIGO = :id/).map((g) => g.repl.id)).toEqual([110, 101, 102]);
		expect(falso.gravados(/DELETE FROM fin\.mv_caixa WHERE CODIGO = :id/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE fin\.ct_receb SET VALOR_PAGO = 0.*WHERE AGRUP_DESTINO = :grupo/s)[0].repl).toEqual({ grupo: 9 });
		expect(r.titulos[0].originadores.map((o) => o.codigo)).toEqual([1, 2]);
	});
});

function r2Soma(lista) { return Math.round(lista.reduce((s, v) => s + v, 0) * 100) / 100; }
