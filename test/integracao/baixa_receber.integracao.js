/*
 * Integração da baixa de recebimentos com MySQL de verdade (bancos descartáveis itbaixa_*): POST /baixa_titulos (tipo R,
 * formas), POST /baixa_titulos/estorno e GET /baixa_titulos/preparar, chamados na API em processo, com o serviço único
 * services/financeiro/baixa/ gravando nas tabelas reais (transação, travas, triggers do desktop).
 * Depois de cada baixa e de cada estorno: invariantes (invariantes.js); no fim de cada ciclo: baixar + estornar devolve
 * as tabelas da baixa ao estado anterior (ciclo.js).
 * Rodar: npm run test:integracao (ver test/integracao/README.md).
 */
const api = require('./api');
const inv = require('./invariantes');
const { U, CONTA, CARTAO, TIPO, PLANO, hoje, novoCliente, novoTitulo, parametro } = require('./banco/cenario');
const { T } = require('./banco/conexao');
const { ciclo, baixar, estornar, esperarStatus, semViolacoes } = require('./ciclo');

const F = (t) => T('financeiro', t);
const HOJE = hoje();
const somarDias = (dias) => hoje(dias);
const linhas = (sql, v) => inv.ler(sql, v);
const um = async (sql, v) => (await inv.ler(sql, v))[0];
const r2 = inv.r2;

/** Título em aberto de um cliente novo; devolve { cliente, titulo }. */
async function tituloNovo(opcoes = {}) {
	const cliente = opcoes.cliente || (await novoCliente({ credito: opcoes.credito || 0, liberado: opcoes.liberado ?? null }));
	const titulo = await novoTitulo({ cliente, valor: 100, ...opcoes, credito: undefined, liberado: undefined });
	return { cliente, titulo };
}
const saldoConta = async (c) => Number((await um(`SELECT SALDO_SISTEMA s FROM ${F('ct_mvto')} WHERE CODIGO = ?`, [c])).s);
const creditoCliente = async (c) => um(`SELECT CREDITO credito, CRED_LIBERADO liberado FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [c]);
const sessaoGravada = (s) => um(`SELECT * FROM ${F('mov_caixa')} WHERE CODIGO = ?`, [s]);
const vinculosDoTitulo = async (t) => ({
	caixa: await linhas(`SELECT X.COD_BAIXA, M.* FROM ${F('caixas_mvtos')} X JOIN ${F('mv_caixa')} M ON M.CODIGO = X.MVTO_CAIXA WHERE X.PAGAR_RECEB = 'R' AND X.CT_PAGAR_RECEB = ? ORDER BY M.CODIGO`, [t]),
	conta: await linhas(`SELECT X.COD_BAIXA, M.* FROM ${F('contas_mvtos')} X JOIN ${F('mv_conta')} M ON M.CODIGO = X.MVTO_CONTA WHERE X.PAGAR_RECEB = 'R' AND X.CT_PAGAR_RECEB = ? ORDER BY M.CODIGO`, [t]),
	cheques: await linhas(`SELECT X.COD_BAIXA, C.* FROM ${F('contas_cheques')} X JOIN ${F('cheques')} C ON C.CODIGO = X.CHEQ_EMIT_RECEB WHERE X.PAGAR_RECEB = 'R' AND X.CT_PAGAR_RECEB = ?`, [t]),
	cartoes: await linhas(`SELECT C.* FROM ${F('contas_cartoes')} X JOIN ${F('cartao_mvtos')} C ON C.CODIGO = X.CARTAO WHERE X.CT_RECEB = ? ORDER BY C.PARCELA`, [t]),
	creditos: await linhas(`SELECT X.COD_BAIXA, 'conta' destino, C.* FROM ${F('contas_cred')} X JOIN ${F('cred_clie')} C ON C.CODIGO = X.CREDITO WHERE X.CT_PAGAR_RECEB = ?
		UNION ALL SELECT X.COD_BAIXA, 'caixa', C.* FROM ${F('caixas_cred')} X JOIN ${F('cred_clie')} C ON C.CODIGO = X.CREDITO WHERE X.CT_PAGAR_RECEB = ?`, [t, t]),
});
const tituloGravado = (t) => um(`SELECT * FROM ${F('ct_receb')} WHERE CODIGO = ?`, [t]);
const cheque = (numero, valor, extra = {}) => ({ banco: '001', agencia: '1234', conta: '55555-0', numero, valor, juros: 0, vencimento: somarDias(20), emitente: 'Emitente fictício', ...extra });
let numeroCheque = 1000;
const novoNumeroCheque = () => String(++numeroCheque);

// O estorno do uso de crédito devolve também o CRED_LIBERADO (corrigido em 04/11/2026): nada a tolerar nos ciclos de crédito.
const liberadoNaoVolta = () => false;

let sessaoJuliana;
beforeAll(async () => {
	sessaoJuliana = await api.caixaAberto(U.JULIANA, CONTA.CAIXA_LOJA, 500);
	await semViolacoes('na abertura do caixa');
});

// ======================================================================================== dinheiro
describe('dinheiro', () => {
	test('sem caixa: juros, multa e desconto em lançamentos à parte pelo tipo de recebimento (Boleto) e troco na conta', async () => {
		const { titulo } = await tituloNovo({ valor: 200, tipo: TIPO.BOLETO, vencimento: somarDias(-10) });
		const devido = await api.devido(U.SUPERVISOR, titulo);
		expect(devido).toBe(206); // 200 + juros 0,1% × 10 dias (2,00) + multa 2% (4,00)
		const saldo = await saldoConta(CONTA.BANCO);
		await ciclo({
			usuario: U.SUPERVISOR,
			corpo: { titulos: [{ codigo: titulo, desconto: 5 }], conta: CONTA.BANCO, troco: 10, formas: { dinheiro: 211 } },
			conferir: async (r) => {
				expect(r).toMatchObject({ total: 201, pago: 201, troco: 10, destino: { tipo: 'conta', conta: CONTA.BANCO } });
				const v = await vinculosDoTitulo(titulo);
				const resumo = v.conta.map((m) => [m.CREDITO_DEBITO, Number(m.VALOR), m.CENTRO_CUSTO]);
				expect(resumo).toEqual([['C', 2, PLANO.JUROS], ['C', 4, PLANO.MULTA], ['D', 5, PLANO.DESCONTO], ['C', 210, PLANO.RECEITA], ['D', 10, PLANO.RECEITA]]);
				expect(new Set(v.conta.map((m) => m.COD_BAIXA))).toEqual(new Set([r.cod_baixa]));
				expect(v.caixa).toEqual([]);
				expect(await saldoConta(CONTA.BANCO)).toBeCloseTo(saldo + 201, 2);
				expect(await tituloGravado(titulo)).toMatchObject({ VALOR_PAGO: '201.00', DESCONTO: '5.00', JUROS: '2.00', VALOR_MULTA: '4.00', DATA_PGTO: HOJE, COD_CAIXA: 0 });
			},
		});
		expect(await saldoConta(CONTA.BANCO)).toBeCloseTo(saldo, 2);
	});

	test('sem caixa: tipo de recebimento sem plano de juros lança tudo num lançamento só', async () => {
		const { titulo } = await tituloNovo({ valor: 150 });
		await ciclo({
			usuario: U.SUPERVISOR, corpo: { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 150 } },
			conferir: async () => {
				const v = await vinculosDoTitulo(titulo);
				expect(v.conta.map((m) => [m.CREDITO_DEBITO, Number(m.VALOR)])).toEqual([['C', 150]]);
			},
		});
	});

	test('sem caixa: tipo que não movimenta conta baixa o título sem lançamento na conta', async () => {
		const { titulo } = await tituloNovo({ valor: 80, tipo: TIPO.SEM_MOVIMENTO });
		await ciclo({
			usuario: U.SUPERVISOR, corpo: { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 80 } },
			conferir: async (r) => {
				expect(r.message).toMatch(/não movimenta conta/);
				expect((await vinculosDoTitulo(titulo)).conta).toEqual([]);
				expect((await tituloGravado(titulo)).VALOR_PAGO).toBe('80.00');
			},
		});
	});

	test('com caixa: lançamento D no caixa, COD_CAIXA no título e saldos da sessão regravados', async () => {
		const { titulo } = await tituloNovo({ valor: 200, tipo: TIPO.BOLETO, vencimento: somarDias(-10) });
		const antes = await sessaoGravada(sessaoJuliana);
		await ciclo({
			usuario: U.JULIANA, corpo: { titulos: [titulo], formas: { dinheiro: 206 } },
			conferir: async (r) => {
				expect(r.destino).toMatchObject({ tipo: 'caixa', sessao: sessaoJuliana });
				const v = await vinculosDoTitulo(titulo);
				expect(v.caixa.map((m) => [m.TIPO_RECEBIMENTO, m.CREDITO_DEBITO, Number(m.VALOR)])).toEqual([['D', 'C', 206]]);
				expect(v.conta).toEqual([]);
				expect((await tituloGravado(titulo)).COD_CAIXA).toBe(sessaoJuliana);
				expect(Number((await sessaoGravada(sessaoJuliana)).SALDO_DINHEIRO)).toBeCloseTo(Number(antes.SALDO_DINHEIRO) + 206, 2);
				expect((await api.saldosCalculados(sessaoJuliana)).dinheiro).toBeCloseTo(Number(antes.SALDO_DINHEIRO) + 206, 2);
			},
		});
	});

	test('prévia (GET /baixa_titulos/preparar) mostra o caixa aberto e os juros sugeridos', async () => {
		const { titulo } = await tituloNovo({ valor: 200, tipo: TIPO.BOLETO, vencimento: somarDias(-10) });
		const r = esperarStatus(await api.preparar(U.JULIANA, titulo), 200);
		expect(r.destino).toMatchObject({ tipo: 'caixa', sessao: sessaoJuliana });
		expect(r.titulos[0]).toMatchObject({ juros: 2, multa: 4, devido: 206, dias_atraso: 10 });
		expect(r.permissoes['102.37'].liberado).toBe(true);
	});
});

// ======================================================================================== Pix
describe('Pix', () => {
	test('com caixa: X no caixa e crédito na conta do Pix, ligados ao título', async () => {
		const { titulo } = await tituloNovo({ valor: 120 });
		const saldoPix = await saldoConta(CONTA.PIX);
		await ciclo({
			usuario: U.JULIANA, corpo: { titulos: [titulo], formas: { pix: { valor: 120, conta: CONTA.PIX } } },
			conferir: async () => {
				const v = await vinculosDoTitulo(titulo);
				expect(v.caixa.map((m) => [m.TIPO_RECEBIMENTO, Number(m.VALOR), m.ID_CONTA_PIX])).toEqual([['X', 120, CONTA.PIX]]);
				expect(v.conta.map((m) => [m.CONTA, m.CREDITO_DEBITO, Number(m.VALOR)])).toEqual([[CONTA.PIX, 'C', 120]]);
				expect(await saldoConta(CONTA.PIX)).toBeCloseTo(saldoPix + 120, 2);
				expect(Number((await sessaoGravada(sessaoJuliana)).SALDO_PIX)).toBeGreaterThanOrEqual(120);
			},
		});
		expect(await saldoConta(CONTA.PIX)).toBeCloseTo(saldoPix, 2);
	});

	test('sem caixa: recusado (422), nada gravado', async () => {
		const { titulo } = await tituloNovo({ valor: 50 });
		const antes = await inv.foto();
		const r = await api.baixar(U.SUPERVISOR, { titulos: [titulo], conta: CONTA.BANCO, formas: { pix: { valor: 50, conta: CONTA.PIX } } });
		expect(r.status).toBe(422);
		expect(r.body.message).toMatch(/Pix só é recebido com o caixa aberto/);
		expect(inv.comparar(antes, await inv.foto())).toEqual([]);
	});

	test('com caixa, em conta que não movimenta Pix: recusado (422)', async () => {
		const { titulo } = await tituloNovo({ valor: 50 });
		const r = await api.baixar(U.JULIANA, { titulos: [titulo], formas: { pix: { valor: 50, conta: CONTA.SEM_PIX } } });
		expect(r.status).toBe(422);
		expect(r.body.message).toMatch(/não movimenta Pix/);
		expect((await tituloGravado(titulo)).VALOR_PAGO).toBe('0.00');
	});
});

// ======================================================================================== cheque
describe('cheque', () => {
	test('com caixa: cheque bloqueado no caixa (X) com COD_CAIXA e lançamento R', async () => {
		const { titulo, cliente } = await tituloNovo({ valor: 300 });
		const numero = novoNumeroCheque();
		await ciclo({
			usuario: U.JULIANA, corpo: { titulos: [titulo], formas: { cheques: [cheque(numero, 300)] } },
			conferir: async (r) => {
				const v = await vinculosDoTitulo(titulo);
				expect(v.cheques).toHaveLength(1);
				expect(v.cheques[0]).toMatchObject({ SITUACAO: 'X', COD_CAIXA: sessaoJuliana, CONTA_ORIGEM: sessaoJuliana, CLIENTE: cliente, NUM_CHEQUE: numero, VALOR: '300.00', COD_BAIXA: r.cod_baixa });
				expect(v.caixa.map((m) => [m.TIPO_RECEBIMENTO, Number(m.VALOR)])).toEqual([['R', 300]]);
				expect(Number((await sessaoGravada(sessaoJuliana)).SALDO_CHEQUE)).toBeGreaterThanOrEqual(300);
			},
		});
	});

	test('sem caixa: cheque em carteira (C) na conta, sem lançamento na conta', async () => {
		const { titulo } = await tituloNovo({ valor: 250 });
		const saldo = await saldoConta(CONTA.BANCO);
		await ciclo({
			usuario: U.SUPERVISOR, corpo: { titulos: [titulo], conta: CONTA.BANCO, formas: { cheques: [cheque(novoNumeroCheque(), 250)] } },
			conferir: async () => {
				const v = await vinculosDoTitulo(titulo);
				expect(v.cheques[0]).toMatchObject({ SITUACAO: 'C', COD_CAIXA: 0, CONTA_ORIGEM: CONTA.BANCO });
				expect(v.conta).toEqual([]);
				expect(await saldoConta(CONTA.BANCO)).toBeCloseTo(saldo, 2);
			},
		});
	});

	test('cheque repetido (mesma agência, conta e número) é recusado (409)', async () => {
		const a = await tituloNovo({ valor: 90 });
		const b = await tituloNovo({ valor: 90 });
		const numero = novoNumeroCheque();
		await baixar(U.SUPERVISOR, { titulos: [a.titulo], conta: CONTA.BANCO, formas: { cheques: [cheque(numero, 90)] } });
		const r = await api.baixar(U.SUPERVISOR, { titulos: [b.titulo], conta: CONTA.BANCO, formas: { cheques: [cheque(numero, 90)] } });
		expect(r.status).toBe(409);
		expect(r.body.cheques_repetidos).toHaveLength(1);
		expect((await tituloGravado(b.titulo)).VALOR_PAGO).toBe('0.00');
		await estornar(U.SUPERVISOR, a.titulo);
	});
});

// ======================================================================================== cartão
describe('cartão', () => {
	test('débito com caixa: um recebível, líquido = bruto − taxa, crédito no dia seguinte', async () => {
		const { titulo } = await tituloNovo({ valor: 200 });
		await ciclo({
			usuario: U.JULIANA, corpo: { titulos: [titulo], formas: { cartoes: [{ cartao: CARTAO.DEBITO, valor: 200, doc: '111', autorizacao: 'A1' }] } },
			conferir: async () => {
				const v = await vinculosDoTitulo(titulo);
				expect(v.cartoes.map((c) => [Number(c.VALOR_BRUTO), Number(c.VALOR_LIQ), Number(c.JUROS), c.DATA_LANCAMENTO, c.DATA_CREDITO, c.BAIXADO, c.DOC_CARTAO]))
					.toEqual([[200, 197, 1.5, HOJE, somarDias(1), 'N', '111']]);
				expect(v.caixa.map((m) => [m.TIPO_RECEBIMENTO, Number(m.VALOR)])).toEqual([['C', 200]]);
			},
		});
	});

	test('crédito administradora sem caixa: um recebível com crédito em 30 dias, nada na conta', async () => {
		const { titulo } = await tituloNovo({ valor: 400 });
		await ciclo({
			usuario: U.SUPERVISOR, corpo: { titulos: [titulo], conta: CONTA.BANCO, formas: { cartoes: [{ cartao: CARTAO.CREDITO_ADM, valor: 400, parcelas: 4 }] } },
			conferir: async () => {
				const v = await vinculosDoTitulo(titulo);
				expect(v.cartoes.map((c) => [c.PARCELA, Number(c.VALOR_BRUTO), Number(c.VALOR_LIQ), c.DATA_CREDITO])).toEqual([[1, 400, 386, somarDias(30)]]);
				expect(v.conta).toEqual([]);
			},
		});
	});

	test('crédito loja em 3 parcelas com caixa: bruto dividido, líquido = (bruto − taxa) / 3, datas a cada 30 dias', async () => {
		const { titulo } = await tituloNovo({ valor: 300 });
		await ciclo({
			usuario: U.JULIANA, corpo: { titulos: [titulo], formas: { cartoes: [{ cartao: CARTAO.CREDITO_LOJA, valor: 300, parcelas: 3 }] } },
			conferir: async (r) => {
				const v = await vinculosDoTitulo(titulo);
				expect(v.cartoes.map((c) => [c.PARCELA, Number(c.VALOR_BRUTO), r2(c.VALOR_LIQ), c.DATA_CREDITO])).toEqual([
					[1, 100, 97.01, somarDias(30)], [2, 100, 97.01, somarDias(60)], [3, 100, 97.01, somarDias(90)],
				]);
				expect(r2(v.cartoes.reduce((s, c) => s + Number(c.VALOR_LIQ), 0))).toBeCloseTo(300 - 300 * 0.0299, 2);
				expect(r.recebiveis).toHaveLength(3);
			},
		});
	});

	test('cartão inexistente é recusado (422)', async () => {
		const { titulo } = await tituloNovo({ valor: 10 });
		const r = await api.baixar(U.JULIANA, { titulos: [titulo], formas: { cartoes: [{ cartao: 999, valor: 10 }] } });
		expect(r.status).toBe(422);
	});
});

// ======================================================================================== crédito do cliente
describe('crédito do cliente', () => {
	test('sem caixa: usa o crédito do próprio cliente (débito em cred_clie + contas_cred, saldo e liberado baixam)', async () => {
		const { titulo, cliente } = await tituloNovo({ valor: 300, credito: 500 });
		await ciclo({
			usuario: U.SUPERVISOR, corpo: { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 200, credito: { cliente, valor: 100 } } },
			conferir: async (r) => {
				expect(r.credito_usado).toBe(100);
				expect(await creditoCliente(cliente)).toEqual({ credito: '400.00', liberado: '400.00' });
				const v = await vinculosDoTitulo(titulo);
				expect(v.creditos.map((c) => [c.destino, c.CREDITO_DEBITO, Number(c.VALOR), c.COD_BAIXA])).toEqual([['conta', 'D', 100, r.cod_baixa]]);
			},
			tolerar: liberadoNaoVolta,
		});
		expect(Number((await creditoCliente(cliente)).credito)).toBe(500);
	});

	test('com caixa: lançamento T de débito no caixa e caixas_cred', async () => {
		const { titulo, cliente } = await tituloNovo({ valor: 100, credito: 100 });
		await ciclo({
			usuario: U.JULIANA, corpo: { titulos: [titulo], formas: { credito: { cliente, valor: 100 } } },
			conferir: async () => {
				const v = await vinculosDoTitulo(titulo);
				expect(v.caixa.map((m) => [m.TIPO_RECEBIMENTO, m.CREDITO_DEBITO, Number(m.VALOR)])).toEqual([['T', 'D', 100]]);
				expect(v.creditos.map((c) => c.destino)).toEqual(['caixa']);
				expect(Number((await creditoCliente(cliente)).credito)).toBe(0);
			},
			tolerar: liberadoNaoVolta,
		});
	});

	test('crédito de outro cliente: recusado com o parâmetro N e aceito com S', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		const outro = await novoCliente({ credito: 300 });
		const corpo = { titulos: [titulo], conta: CONTA.BANCO, formas: { credito: { cliente: outro, valor: 100 } } };
		const recusa = await api.baixar(U.SUPERVISOR, corpo);
		expect(recusa.status).toBe(422);
		expect(recusa.body.message).toMatch(/crédito do próprio cliente/);
		await parametro('parametros', 'CREDITO_OUTRO_CLIENTE_FORNECEDO', 'S');
		try {
			await ciclo({
				usuario: U.SUPERVISOR, corpo,
				conferir: async () => {
					expect(Number((await creditoCliente(outro)).credito)).toBe(200);
					expect((await tituloGravado(titulo)).CLIENTE_CREDITO_ID).toBe(outro);
				},
				tolerar: liberadoNaoVolta,
			});
		} finally {
			await parametro('parametros', 'CREDITO_OUTRO_CLIENTE_FORNECEDO', 'N');
		}
	});

	test('empresa com BLOQ_CRED_CLI: só o crédito liberado pode ser usado', async () => {
		const { titulo, cliente } = await tituloNovo({ valor: 100, credito: 500, liberado: 50 });
		await parametro('empresas', 'BLOQ_CRED_CLI', 'S');
		try {
			const recusa = await api.baixar(U.SUPERVISOR, { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 0, credito: { cliente, valor: 100 } } });
			expect(recusa.status).toBe(422);
			expect(recusa.body.message).toMatch(/só deixa usar o crédito liberado/);
			const previa = esperarStatus(await api.preparar(U.SUPERVISOR, titulo), 200);
			expect(previa.credito).toMatchObject({ saldo: 500, liberado: 50, disponivel: 50 });
			await ciclo({ usuario: U.SUPERVISOR, corpo: { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 50, credito: { cliente, valor: 50 } } }, tolerar: liberadoNaoVolta });
		} finally {
			await parametro('empresas', 'BLOQ_CRED_CLI', 'N');
		}
	});
});

// ======================================================================================== valor a mais, troco, mista
describe('valor a mais e troco', () => {
	test('com caixa: valor a mais como troco (S no caixa)', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		await ciclo({
			usuario: U.JULIANA, corpo: { titulos: [titulo], troco: 50, formas: { dinheiro: 150 } },
			conferir: async () => {
				const v = await vinculosDoTitulo(titulo);
				expect(v.caixa.map((m) => [m.TIPO_RECEBIMENTO, m.CREDITO_DEBITO, Number(m.VALOR)])).toEqual([['D', 'C', 150], ['S', 'D', 50]]);
			},
		});
	});

	test('com caixa: valor a mais sem troco vira crédito do cliente (T crédito + caixas_cred)', async () => {
		const { titulo, cliente } = await tituloNovo({ valor: 100 });
		await ciclo({
			usuario: U.JULIANA, corpo: { titulos: [titulo], formas: { dinheiro: 130 } },
			conferir: async (r) => {
				expect(r.credito_gerado).toBe(30);
				expect(Number((await creditoCliente(cliente)).credito)).toBe(30);
				const v = await vinculosDoTitulo(titulo);
				expect(v.caixa.map((m) => [m.TIPO_RECEBIMENTO, m.CREDITO_DEBITO, Number(m.VALOR)])).toEqual([['D', 'C', 130], ['T', 'C', 30]]);
			},
		});
		expect(Number((await creditoCliente(cliente)).credito)).toBe(0);
	});

	test('sem caixa: valor a mais vira crédito (contas_cred) e o dinheiro inteiro entra na conta', async () => {
		const { titulo, cliente } = await tituloNovo({ valor: 100 });
		await ciclo({
			usuario: U.SUPERVISOR, corpo: { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 125 } },
			conferir: async () => {
				expect(Number((await creditoCliente(cliente)).credito)).toBe(25);
				const v = await vinculosDoTitulo(titulo);
				expect(v.conta.map((m) => Number(m.VALOR))).toEqual([125]);
				expect(v.creditos.map((c) => [c.destino, c.CREDITO_DEBITO, Number(c.VALOR)])).toEqual([['conta', 'C', 25]]);
			},
		});
	});

	test('troco maior que o dinheiro do caixa é recusado (422)', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		const saldo = (await api.saldosCalculados(sessaoJuliana)).dinheiro;
		const r = await api.baixar(U.JULIANA, { titulos: [titulo], troco: saldo + 1, formas: { pix: { valor: 100 + saldo + 1, conta: CONTA.PIX } } });
		expect(r.status).toBe(422);
		expect(r.body.message).toMatch(/Saldo em dinheiro insuficiente no caixa para o troco/);
	});

	test('troco maior que o valor a mais é recusado (422)', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		const r = await api.baixar(U.SUPERVISOR, { titulos: [titulo], conta: CONTA.BANCO, troco: 30, formas: { dinheiro: 110 } });
		expect(r.status).toBe(422);
	});
});

describe('baixa mista (várias formas e vários títulos)', () => {
	test('com caixa: dinheiro + Pix + cheque + cartão + crédito em 2 títulos, com troco', async () => {
		const cliente = await novoCliente({ credito: 100 });
		const t1 = await novoTitulo({ cliente, valor: 300 });
		const t2 = await novoTitulo({ cliente, valor: 200 });
		await ciclo({
			usuario: U.JULIANA,
			corpo: {
				titulos: [t1, t2], troco: 20,
				formas: { dinheiro: 120, pix: { valor: 100, conta: CONTA.PIX }, cheques: [cheque(novoNumeroCheque(), 100)], cartoes: [{ cartao: CARTAO.CREDITO_LOJA, valor: 100, parcelas: 2 }], credito: { cliente, valor: 100 } },
			},
			conferir: async (r) => {
				expect(r).toMatchObject({ total: 500, pago: 500, troco: 20, credito_usado: 100 });
				// Rateio pelo devido (300/200): cada forma 60%/40%
				expect(r.titulos.map((x) => x.formas)).toEqual([
					{ dinheiro: 72, pix: 60, cheques: 60, cartoes: 60 }, { dinheiro: 48, pix: 40, cheques: 40, cartoes: 40 },
				]);
				const [a, b] = [await vinculosDoTitulo(t1), await vinculosDoTitulo(t2)];
				expect(a.cheques.map((c) => c.CODIGO)).toEqual(b.cheques.map((c) => c.CODIGO));
				expect(a.cartoes).toHaveLength(2);
				expect(new Set([...a.caixa, ...b.caixa].map((m) => m.COD_BAIXA))).toEqual(new Set([r.cod_baixa]));
				expect(Number((await creditoCliente(cliente)).credito)).toBe(0);
			},
			tolerar: liberadoNaoVolta,
		});
	});

	test('sem caixa: dinheiro + cheque + cartão + crédito em 2 títulos', async () => {
		const cliente = await novoCliente({ credito: 50 });
		const t1 = await novoTitulo({ cliente, valor: 100 });
		const t2 = await novoTitulo({ cliente, valor: 100, tipo: TIPO.BOLETO, vencimento: somarDias(-5) }); // 100 + 0,50 + 2,00
		await ciclo({
			usuario: U.SUPERVISOR,
			corpo: { titulos: [t1, t2], conta: CONTA.BANCO, formas: { dinheiro: 52.5, cheques: [cheque(novoNumeroCheque(), 50)], cartoes: [{ cartao: CARTAO.DEBITO, valor: 50 }], credito: { cliente, valor: 50 } } },
			conferir: async (r) => expect(r).toMatchObject({ total: 202.5, pago: 202.5 }),
			tolerar: liberadoNaoVolta,
		});
	});
});

// ======================================================================================== parcial e Antecipar
describe('parcial', () => {
	test('valor a menos sem confirmar: 409 pedindo a confirmação, nada gravado', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		const antes = await inv.foto();
		const r = await api.baixar(U.SUPERVISOR, { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 60 } });
		expect(r.status).toBe(409);
		expect(r.body).toMatchObject({ parcial: true, falta: 40 });
		expect(inv.comparar(antes, await inv.foto())).toEqual([]);
	});

	test('vários títulos com valor a menos: recusado (422)', async () => {
		const a = await tituloNovo({ valor: 100 });
		const b = await tituloNovo({ cliente: a.cliente, valor: 100 });
		const r = await api.baixar(U.SUPERVISOR, { titulos: [a.titulo, b.titulo], conta: CONTA.BANCO, parcial: true, formas: { dinheiro: 150 } });
		expect(r.status).toBe(422);
	});

	test.each([['sem caixa', U.SUPERVISOR, { conta: CONTA.BANCO }], ['com caixa', U.JULIANA, {}]])('%s: título fica com o pago e o restante vira título novo; o estorno mantém o restante (como o desktop)', async (_, usuario, extra) => {
		const { titulo } = await tituloNovo({ valor: 100 });
		let novo;
		const { diferencas } = await ciclo({
			usuario, corpo: { titulos: [titulo], parcial: true, formas: { dinheiro: 60 }, ...extra },
			conferir: async (r) => {
				novo = r.titulos[0].titulo_restante;
				expect(novo).toBeGreaterThan(0);
				expect(await tituloGravado(titulo)).toMatchObject({ VALOR: '60.00', VALOR_PAGO: '60.00', PARCIAL: 'S' });
				expect(await tituloGravado(novo)).toMatchObject({ VALOR: '40.00', VALOR_PAGO: '0.00', PARCIAL: 'N', CLIENTE: (await tituloGravado(titulo)).CLIENTE });
			},
			// O restante e a divisão do título original ficam (o desktop também não junta de volta no estorno)
			tolerar: (d) => d.tabela === 'ct_receb' && ((d.tipo === 'incluido') || (d.tipo === 'alterado' && ['VALOR', 'PARCIAL'].includes(d.coluna))),
		});
		expect(diferencas.filter((d) => d.tipo === 'incluido').map((d) => d.chave)).toEqual([String(novo)]);
		expect(await tituloGravado(titulo)).toMatchObject({ VALOR: '60.00', VALOR_PAGO: '0.00', DATA_PGTO: '0000-00-00' });
	});
});

describe('Antecipar', () => {
	test('sem caixa: o valor pago vira crédito do cliente; o estorno lança o débito "Estorno de crédito"', async () => {
		const { titulo, cliente } = await tituloNovo({ valor: 100 });
		await ciclo({
			usuario: U.SUPERVISOR, corpo: { titulos: [titulo], conta: CONTA.BANCO, antecipar: true, formas: { dinheiro: 100 } },
			conferir: async () => {
				expect(Number((await creditoCliente(cliente)).credito)).toBe(100);
				expect((await tituloGravado(titulo)).RECEBIMENTO_ANTECIPADO).toBe('S');
			},
			// Como o desktop, o crédito antecipado e o débito do estorno ficam em cred_clie (sem vínculo com a baixa)
			tolerar: (d) => d.tabela === 'cred_clie' && d.tipo === 'incluido' && Number(d.linha.CLIENTE) === cliente,
		});
		expect(Number((await creditoCliente(cliente)).credito)).toBe(0);
		const lancs = await linhas(`SELECT CREDITO_DEBITO t, VALOR v FROM ${F('cred_clie')} WHERE CLIENTE = ? ORDER BY CODIGO`, [cliente]);
		expect(lancs.map((l) => [l.t, Number(l.v)])).toEqual([['C', 100], ['D', 100]]);
	});

	test('Antecipar com crédito do cliente na mesma baixa é recusado (422)', async () => {
		const { titulo, cliente } = await tituloNovo({ valor: 100, credito: 100 });
		const r = await api.baixar(U.SUPERVISOR, { titulos: [titulo], conta: CONTA.BANCO, antecipar: true, formas: { credito: { cliente, valor: 100 } } });
		expect(r.status).toBe(422);
	});
});

// ======================================================================================== permissões
describe('permissões negadas (usuário sem supervisor)', () => {
	const negar = async (usuario, corpo, codigo) => {
		const antes = await inv.foto();
		const r = await api.baixar(usuario, { conta: CONTA.BANCO, ...corpo });
		expect(r.status).toBe(403);
		expect(r.body.permissao).toBe(codigo);
		expect(r.body.message).toMatch(new RegExp(`\\(${codigo.replace('.', '\\.')}\\)`));
		expect(inv.comparar(antes, await inv.foto())).toEqual([]);
	};
	test('102.24: data da baixa diferente de hoje', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		await negar(U.RAFAEL, { titulos: [titulo], data: somarDias(-1), formas: { dinheiro: 100 } }, '102.24');
	});
	test('102.22: juros diferentes do sugerido', async () => {
		const { titulo } = await tituloNovo({ valor: 100, tipo: TIPO.BOLETO, vencimento: somarDias(-10) });
		await negar(U.RAFAEL, { titulos: [{ codigo: titulo, juros: 0 }], formas: { dinheiro: 102 } }, '102.22');
	});
	test('102.25: desconto na baixa', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		await negar(U.RAFAEL, { titulos: [{ codigo: titulo, desconto: 5 }], formas: { dinheiro: 95 } }, '102.25');
	});
	test('102.17: desconto acima do máximo (DESC_MAX_RECEB = 10%) com a 102.25', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		await negar(U.PAULA, { titulos: [{ codigo: titulo, desconto: 15 }], formas: { dinheiro: 85 } }, '102.17');
		// Dentro do máximo passa
		await ciclo({ usuario: U.PAULA, corpo: { titulos: [{ codigo: titulo, desconto: 10 }], conta: CONTA.BANCO, formas: { dinheiro: 90 } }, estornarComo: U.SUPERVISOR });
	});
	test('102.37: valor a mais virando crédito e uso do crédito do cliente', async () => {
		const { titulo, cliente } = await tituloNovo({ valor: 100, credito: 100 });
		await negar(U.RAFAEL, { titulos: [titulo], formas: { dinheiro: 120 } }, '102.37');
		await negar(U.RAFAEL, { titulos: [titulo], formas: { credito: { cliente, valor: 100 } } }, '102.37');
	});
	test('sem permissão nenhuma das de ajuste, a baixa simples passa (Rafael na conta liberada)', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		await ciclo({ usuario: U.RAFAEL, corpo: { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 100 } } });
	});
	test('conta não liberada ao colaborador é recusada (422)', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		const r = await api.baixar(U.RAFAEL, { titulos: [titulo], conta: CONTA.SEM_PIX, formas: { dinheiro: 100 } });
		expect(r.status).toBe(422);
		expect(r.body.message).toMatch(/não está liberada para você/);
	});
});

// ======================================================================================== estorno: prévia e recusas
describe('estorno', () => {
	test('simular não grava nada e devolve o que seria desfeito', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		await baixar(U.SUPERVISOR, { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 100, cheques: [] } });
		const antes = await inv.foto();
		const r = esperarStatus(await api.estornar(U.SUPERVISOR, titulo, { simular: true }), 200);
		expect(r.titulos.map((x) => x.codigo)).toEqual([titulo]);
		expect(inv.comparar(antes, await inv.foto())).toEqual([]);
		await estornar(U.SUPERVISOR, titulo);
	});

	test('título em aberto: 409', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		expect((await api.estornar(U.SUPERVISOR, titulo)).status).toBe(409);
	});

	test('cheque depositado: recusado até voltar para a carteira', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		const r = await baixar(U.SUPERVISOR, { titulos: [titulo], conta: CONTA.BANCO, formas: { cheques: [cheque(novoNumeroCheque(), 100)] } });
		const id = r.cheques[0].id;
		await inv.ler(`UPDATE ${F('cheques')} SET SITUACAO = 'D' WHERE CODIGO = ?`, [id]); // depósito feito no desktop
		const e = await api.estornar(U.SUPERVISOR, titulo);
		expect(e.status).toBe(409);
		expect(e.body.message).toMatch(/Depositado/);
		await inv.ler(`UPDATE ${F('cheques')} SET SITUACAO = 'C' WHERE CODIGO = ?`, [id]);
		await estornar(U.SUPERVISOR, titulo);
	});

	test('cartão baixado (conciliado) ou antecipado: recusado', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		await baixar(U.SUPERVISOR, { titulos: [titulo], conta: CONTA.BANCO, formas: { cartoes: [{ cartao: CARTAO.CREDITO_ADM, valor: 100 }] } });
		const [rec] = (await vinculosDoTitulo(titulo)).cartoes;
		for (const sql of [`UPDATE ${F('cartao_mvtos')} SET BAIXADO = 'S' WHERE CODIGO = ?`, `UPDATE ${F('cartao_mvtos')} SET BAIXADO = 'N', COD_ANTECIPACAO = 7 WHERE CODIGO = ?`]) {
			await inv.ler(sql, [rec.CODIGO]);
			const e = await api.estornar(U.SUPERVISOR, titulo);
			expect(e.status).toBe(409);
			expect(e.body.message).toMatch(/conciliados ou antecipados/);
		}
		await inv.ler(`UPDATE ${F('cartao_mvtos')} SET BAIXADO = 'N', COD_ANTECIPACAO = 0 WHERE CODIGO = ?`, [rec.CODIGO]);
		await estornar(U.SUPERVISOR, titulo);
	});

	test('crédito gerado já usado: recusado até estornar a baixa que usou o crédito', async () => {
		const cliente = await novoCliente();
		const t1 = await novoTitulo({ cliente, valor: 100 });
		const t2 = await novoTitulo({ cliente, valor: 50 });
		const antes = await inv.foto();
		await baixar(U.SUPERVISOR, { titulos: [t1], conta: CONTA.BANCO, formas: { dinheiro: 150 } }); // gera 50 de crédito
		await baixar(U.SUPERVISOR, { titulos: [t2], conta: CONTA.BANCO, formas: { credito: { cliente, valor: 50 } } }); // usa os 50
		const e = await api.estornar(U.SUPERVISOR, t1);
		expect(e.status).toBe(409);
		expect(e.body.message).toMatch(/já foi usado/);
		await estornar(U.SUPERVISOR, t2);
		await estornar(U.SUPERVISOR, t1);
		const tol = require('./ciclo').toleradaPadrao;
		expect(inv.descrever(inv.comparar(antes, await inv.foto(), { tolerar: (d) => tol(d) || liberadoNaoVolta(d) }))).toEqual([]);
	});

	test('lançamento conciliado: recusado até desconciliar', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		await baixar(U.SUPERVISOR, { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 100 } });
		const [mv] = (await vinculosDoTitulo(titulo)).conta;
		await api.conciliar(mv.CODIGO, HOJE);
		await semViolacoes('depois de conciliar');
		const e = await api.estornar(U.SUPERVISOR, titulo);
		expect(e.status).toBe(409);
		expect(e.body.message).toMatch(/conciliado/);
		await api.desconciliar(mv.CODIGO);
		await estornar(U.SUPERVISOR, titulo);
	});

	test('caixa encerrado: recusado até estornar o encerramento', async () => {
		const sessao = await api.abrirCaixa(U.MARCOS, CONTA.CAIXA_ENTREGAS, 0);
		const { titulo } = await tituloNovo({ valor: 100 });
		await baixar(U.MARCOS, { titulos: [titulo], formas: { dinheiro: 100, cheques: [] } });
		await api.fecharCaixa(sessao);
		await api.encerrarCaixa(sessao);
		await semViolacoes('depois de encerrar o caixa');
		const e = await api.estornar(U.MARCOS, titulo);
		expect(e.status).toBe(409);
		expect(e.body.message).toMatch(/já foi encerrado/);
		await api.estornarEncerramento(sessao);
		await estornar(U.MARCOS, titulo);
		const s = await sessaoGravada(sessao);
		expect(Number(s.SALDO_DINHEIRO)).toBe(0);
	});

	test('o estorno do uso de crédito devolve o CREDITO e o CRED_LIBERADO tirados na baixa', async () => {
		const { titulo, cliente } = await tituloNovo({ valor: 100, credito: 300 });
		await baixar(U.SUPERVISOR, { titulos: [titulo], conta: CONTA.BANCO, formas: { credito: { cliente, valor: 100 } } });
		expect(await creditoCliente(cliente)).toEqual({ credito: '200.00', liberado: '200.00' });
		await estornar(U.SUPERVISOR, titulo);
		expect(await creditoCliente(cliente)).toEqual({ credito: '300.00', liberado: '300.00' });
	});

	// Como o desktop (u_consultaReceber.pas: o estorno zera VALOR_PAGO, DATA_PGTO, DESCONTO, JUROS e COD_CAIXA, não a multa),
	// a multa calculada na baixa continua no título depois do estorno
	test('estorno mantém o VALOR_MULTA da baixa, como o desktop', async () => {
		const { titulo } = await tituloNovo({ valor: 200, tipo: TIPO.BOLETO, vencimento: somarDias(-10) });
		await baixar(U.SUPERVISOR, { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 206 } });
		const multa = (await tituloGravado(titulo)).VALOR_MULTA;
		await estornar(U.SUPERVISOR, titulo);
		const depois = await tituloGravado(titulo);
		expect(depois.VALOR_MULTA).toBe(multa);
		expect([depois.DESCONTO, depois.JUROS]).toEqual(['0.00', '0.00']);
	});
});

// ======================================================================================== concorrência
describe('concorrência', () => {
	test('duas baixas simultâneas usando o mesmo saldo de crédito: só uma passa e o saldo nunca fica negativo', async () => {
		const cliente = await novoCliente({ credito: 100 });
		const t1 = await novoTitulo({ cliente, valor: 100 });
		const t2 = await novoTitulo({ cliente, valor: 100 });
		const corpo = (t) => ({ titulos: [t], conta: CONTA.BANCO, formas: { credito: { cliente, valor: 100 } } });
		const rs = await Promise.all([api.baixar(U.SUPERVISOR, corpo(t1)), api.baixar(U.SUPERVISOR, corpo(t2))]);
		expect(rs.map((r) => r.status).sort()).toEqual([201, 422]);
		expect(Number((await creditoCliente(cliente)).credito)).toBe(0);
		await semViolacoes('depois das baixas simultâneas com crédito');
		const ok = rs[0].status === 201 ? t1 : t2;
		await estornar(U.SUPERVISOR, ok);
		expect(Number((await creditoCliente(cliente)).credito)).toBe(100);
	});

	test('cinco baixas simultâneas no mesmo caixa: COD_BAIXA distintos e saldo do caixa = soma', async () => {
		const cliente = await novoCliente();
		const titulos = [];
		for (let i = 1; i <= 5; i++) titulos.push(await novoTitulo({ cliente, valor: 10 * i }));
		const antes = await inv.foto();
		const saldo = (await api.saldosCalculados(sessaoJuliana)).dinheiro;
		const rs = await Promise.all(titulos.map((t, i) => api.baixar(U.JULIANA, { titulos: [t], formas: { dinheiro: 10 * (i + 1) } })));
		expect(rs.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
		expect(new Set(rs.map((r) => r.body.cod_baixa)).size).toBe(5);
		expect(Number((await sessaoGravada(sessaoJuliana)).SALDO_DINHEIRO)).toBeCloseTo(saldo + 150, 2);
		await semViolacoes('depois das baixas simultâneas no caixa');
		for (const t of titulos) await estornar(U.JULIANA, t);
		expect(Number((await sessaoGravada(sessaoJuliana)).SALDO_DINHEIRO)).toBeCloseTo(saldo, 2);
		expect(inv.descrever(inv.comparar(antes, await inv.foto(), { tolerar: require('./ciclo').toleradaPadrao }))).toEqual([]);
	});

	// Corrigido em 04/11/2026: o estorno passou a usar a mesma trava da baixa (antes, dois estornos simultâneos no mesmo
	// caixa regravavam SALDO_* sem ver o lançamento excluído pelo outro, ex.: 600,00 gravado com 500,00 calculado).
	test('estornos simultâneos no mesmo caixa deixam SALDO_* certos', async () => {
		const cliente = await novoCliente();
		const titulos = [];
		for (let i = 1; i <= 5; i++) titulos.push(await novoTitulo({ cliente, valor: 10 * i }));
		for (const [i, t] of titulos.entries()) await baixar(U.JULIANA, { titulos: [t], formas: { dinheiro: 10 * (i + 1) } });
		const es = await Promise.all(titulos.map((t) => api.estornar(U.JULIANA, t)));
		expect(es.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
		try {
			await semViolacoes('depois dos estornos simultâneos no caixa');
		} finally {
			await api.regravarSaldos(sessaoJuliana); // deixa o caixa certo para os cenários seguintes
		}
	});

	test('a mesma baixa enviada duas vezes ao mesmo tempo: só uma grava', async () => {
		const { titulo } = await tituloNovo({ valor: 100 });
		const corpo = { titulos: [titulo], conta: CONTA.BANCO, formas: { dinheiro: 100 } };
		const rs = await Promise.all([api.baixar(U.SUPERVISOR, corpo), api.baixar(U.SUPERVISOR, corpo)]);
		expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
		await semViolacoes('depois da baixa em dobro');
		await estornar(U.SUPERVISOR, titulo);
	});
});

afterAll(() => api.encerrar());
