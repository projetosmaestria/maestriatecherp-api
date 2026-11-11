/*
 * Etapa 6 (6A–6C) do cálculo de impostos contra o ambiente demo (bancos demo_*, dados FICTÍCIOS do teste dourado:
 * empresa 11, transações 901 venda e 902 devolução, clientes 9001–9008, produtos 9001–9010 — demo/dados/fiscal_dourado.js):
 *
 *   npm run test:dourado        (junto com o teste dourado do cálculo; recria os dados fiscais)
 *
 * Grava orçamentos pela API carregada em processo (POST/PUT /pedidos_venda) e confere no banco que os impostos gravados
 * são os do serviço de tributação (os do corpo são ignorados), o TOTAL_GERAL pela fórmula do desktop, a transação
 * (parâmetro da empresa, edição mantém a gravada, obrigatória para finalizar), a presença 9 ↔ 6, o consumidor final e
 * uma linha de IBS/CBS por item. Também GET /pedidos_venda/transacoes e o parâmetro em PUT /parametros_sistema/empresa/11.
 * Apaga no fim os orçamentos que criou e devolve o parâmetro da empresa 11 a vazio.
 */
const jwt = require('jsonwebtoken');
const request = require('supertest');
const u = require('../../demo/dados/util');
const dados = require('../../demo/dados/fiscal_dourado');
const tributacao = require('../../services/fiscal/tributacao');
const imp = require('../../services/vendas/pedido_impostos');

const EMPRESA = 11;
const P = 'demo';
const criados = [];
let app;
let token;
let headers;
let linhaParametroExistia = false;

const sql = async (texto, valores) => (await u.sql(texto, valores));
const um = async (texto, valores) => (await sql(texto, valores))[0];
const parametro = (codigo) => sql(`INSERT INTO ${P}_principal.empresa_parametros (empresa_id, transacao_venda) VALUES (?, ?)
	ON DUPLICATE KEY UPDATE transacao_venda = VALUES(transacao_venda)`, [EMPRESA, codigo]);

// S10 do teste dourado: RJ contribuinte revendedor, tinta com ST e FCP-ST somado + parafuso com FCP próprio
const ITENS = [
	{ sequencia: 1, produto: 9004, quantidade: 10, unitario: 50, desconto: 0 },
	{ sequencia: 2, produto: 9001, quantidade: 10, unitario: 100, desconto: 0 },
];
const corpo = (extra = {}) => ({
	filial_id: EMPRESA, cliente_id: 9006, vendedor_id: 1, setor_id: 1, frete: 'C', valor_frete: 0,
	// Impostos "da tela" de propósito errados: a API precisa ignorá-los (decisão 7)
	total_ipi: 999, valor_icms_sub: 999, base_icms_sub: 999,
	produtos: ITENS.map((i) => ({ ...i, valor_icms: 999, regra_icms: 77, aliq_val_ipi: 55, cst: '000' })),
	...extra,
});

beforeAll(async () => {
	if (u.PREFIXO !== 'demo') throw new Error('Este teste só grava nos bancos demo_*.');
	if (process.env.DOURADO_SEM_RECRIAR !== '1') await dados.gerar();
	const { tokenAplicacao } = require('../../demo/token');
	app = require('../../app');
	token = jwt.sign({ codigo: 1 }, process.env.SECRET);
	headers = { 'token-api-sax': await tokenAplicacao(), 'x-access-token': token };
	linhaParametroExistia = !!(await um(`SELECT 1 x FROM ${P}_principal.empresa_parametros WHERE empresa_id = ?`, [EMPRESA]));
	await parametro(null);
});

afterAll(async () => {
	if (criados.length) {
		await sql(`DELETE FROM ${P}_principal.pro_orca WHERE ORCAMENTO IN (?)`, [criados]);
		await sql(`DELETE FROM ${P}_principal.ser_orca WHERE ORCAMENTO IN (?)`, [criados]);
		await sql(`DELETE FROM ${P}_principal.par_orca WHERE ORCAMENTO IN (?)`, [criados]);
		await sql(`DELETE FROM ${P}_principal.cad_orca WHERE CODIGO IN (?)`, [criados]);
	}
	if (linhaParametroExistia) await parametro(null).catch(() => {});
	else await sql(`DELETE FROM ${P}_principal.empresa_parametros WHERE empresa_id = ?`, [EMPRESA]).catch(() => {});
	await u.fechar();
});

const enviar = (metodo, rota, body) => request(app)[metodo](rota).set(headers).send(body);

describe('pedido de venda: impostos calculados e gravados pela API (etapa 6C, demo)', () => {
	test('GET /pedidos_venda/transacoes: parâmetro vazio e só as transações de saída para cliente', async () => {
		const r = await request(app).get(`/pedidos_venda/transacoes?filial=${EMPRESA}`).set(headers);
		expect(r.status).toBe(200);
		expect(r.body.parametro).toBeNull();
		expect(r.body.transacoes.map((t) => t.codigo)).toEqual([901]); // 902 é devolução (entrada)
		expect(r.body.restrita_ao_vendedor).toBe(false);
	});

	test('parâmetro da empresa (tipo transacao): recusa a de entrada, aceita a de venda, a tela recebe as opções', async () => {
		const ruim = await enviar('put', `/parametros_sistema/empresa/${EMPRESA}`, { transacao_venda: 902 });
		expect(ruim.status).toBe(422);
		expect(ruim.body.message).toMatch(/não serve para orçamentos e pedidos/);
		const ok = await enviar('put', `/parametros_sistema/empresa/${EMPRESA}`, { transacao_venda: 901 });
		expect(ok.status).toBe(200);
		expect((await um(`SELECT transacao_venda t FROM ${P}_principal.empresa_parametros WHERE empresa_id = ?`, [EMPRESA])).t).toBe(901);
		const leitura = await request(app).get(`/parametros_sistema/empresa/${EMPRESA}`).set(headers);
		const def = leitura.body.assuntos.find((a) => a.chave === 'vendas').empresa.find((c) => c.chave === 'transacao_venda');
		expect(def).toMatchObject({ tipo: 'transacao' });
		expect(Object.keys(def.opcoes)).toEqual(['0', '901']);
		expect(leitura.body.valores.transacao_venda).toBe(901);
		const vazio = await enviar('put', `/parametros_sistema/empresa/${EMPRESA}`, { transacao_venda: 0 });
		expect(vazio.status).toBe(200);
		expect((await um(`SELECT transacao_venda t FROM ${P}_principal.empresa_parametros WHERE empresa_id = ?`, [EMPRESA])).t).toBeNull();
	});

	test('sem transação e sem parâmetro: orçamento em aberto grava (TRANSACAO 0, aviso); finalizar exige a transação', async () => {
		const aberto = await enviar('post', '/pedidos_venda', corpo());
		expect(aberto.status).toBe(201);
		criados.push(aberto.body.codigo);
		expect(aberto.body.avisos_impostos.join(' ')).toMatch(/Sem transação/);
		expect((await um(`SELECT TRANSACAO t FROM ${P}_principal.cad_orca WHERE CODIGO = ?`, [aberto.body.codigo])).t).toBe(0);
		const fin = await enviar('post', '/pedidos_venda', corpo({ finalizar: true }));
		expect(fin.status).toBe(422);
		expect(fin.body.erros.join(' ')).toMatch(/Escolha a transação para finalizar/);
	});

	test('com transação: grava o resultado do serviço de tributação, não o corpo; presença 9 → 6; IBS/CBS uma linha por item', async () => {
		const r = await enviar('post', '/pedidos_venda', corpo({ transacao: 901, indicador_presenca: 9, adic_financeiro: 2.5 }));
		expect(r.status).toBe(201);
		const codigo = r.body.codigo;
		criados.push(codigo);

		const esperado = await tributacao.calcular(imp.entradaDoCalculo({
			filial: EMPRESA, cliente: 9006, transacao: 901, presenca: 9, frete: 'C', despesas: {}, produtos: ITENS, servicos: [],
		}), { incluirRegras: true });
		const t = esperado.produtos.totais;
		expect(t.icmsSt).toBeGreaterThan(0);
		expect(t.fcpSt).toBeGreaterThan(0);

		const c = await um(`SELECT TRANSACAO, CONSUMIDOR_FINAL, INDICADOR_PRESENCA, TOTAL_IPI, VALOR_ICMS_SUB, BASE_ICMS_SUB, BASE_FCP, VALOR_FCP,
			BASE_FCPST, VALOR_FCPST, TOTAL_GERAL, TOTAL_PRODUTOS FROM ${P}_principal.cad_orca WHERE CODIGO = ?`, [codigo]);
		expect(c).toMatchObject({ TRANSACAO: 901, CONSUMIDOR_FINAL: 'N', INDICADOR_PRESENCA: 6 });
		expect(Number(c.VALOR_ICMS_SUB)).toBeCloseTo(t.icmsSt, 2);
		expect(Number(c.BASE_ICMS_SUB)).toBeCloseTo(t.baseIcmsSt, 2);
		expect(Number(c.TOTAL_IPI)).toBeCloseTo(t.ipi, 2);
		expect(Number(c.VALOR_FCP)).toBeCloseTo(t.fcp, 2);
		expect(Number(c.VALOR_FCPST)).toBeCloseTo(t.fcpSt, 2);
		// TOTAL_GERAL pela fórmula do desktop (= total da nota do cálculo) + acréscimo financeiro
		expect(Number(c.TOTAL_GERAL)).toBeCloseTo(esperado.total.total + 2.5, 2);
		expect(r.body.total_geral).toBeCloseTo(esperado.total.total + 2.5, 2);

		const itens = await sql(`SELECT p.CODIGO, p.SEQUENCIA, p.REGRA_ICMS, p.CST, p.ALIQ_ICMS, p.ALIQ_VAL_IPI, p.BASE_ICMS, p.VALOR_ICMS, p.REGRA_FCP, p.ALIQ_FCP,
			p.REGRA_COFINS, p.ALIQ_SUBST, p.MARG_SUBST, (SELECT COUNT(*) FROM ${P}_principal.pro_orca_ibscbs i WHERE i.PRO_ORCA_ID = p.CODIGO) ibscbs
			FROM ${P}_principal.pro_orca p WHERE p.ORCAMENTO = ? ORDER BY p.SEQUENCIA`, [codigo]);
		expect(itens).toHaveLength(2);
		for (const it of itens) {
			const calc = esperado.produtos.itens.find((x) => Number(x.sequencia) === it.SEQUENCIA);
			const col = imp.colunasProduto(calc);
			expect(it.REGRA_ICMS).toBe(col.REGRA_ICMS);
			expect(it.REGRA_ICMS).not.toBe(77);
			expect(String(it.CST).trim()).toBe(col.CST);
			expect(Number(it.ALIQ_VAL_IPI)).toBeCloseTo(col.ALIQ_VAL_IPI, 4);
			expect(Number(it.VALOR_ICMS)).toBeCloseTo(col.VALOR_ICMS, 2);
			expect(it.REGRA_FCP).toBe(col.REGRA_FCP);
			expect(Number(it.ALIQ_SUBST)).toBeCloseTo(col.ALIQ_SUBST, 2);
			expect(it.ibscbs).toBe(1);
		}

		// Leitura: transação com o nome, presença de volta no código da NF-e (6 → 9)
		const g = await request(app).get(`/pedidos_venda/${codigo}`).set(headers);
		expect(g.status).toBe(200);
		expect(g.body).toMatchObject({ transacao: { codigo: 901 }, indicador_presenca: 9, consumidor_final: 'N', tributos: 'S' });
	});

	test('edição: recalcula (quantidade nova), mantém uma linha de IBS/CBS por item e a transação gravada com o parâmetro preenchido', async () => {
		const r = await enviar('post', '/pedidos_venda', corpo({ transacao: 901 }));
		expect(r.status).toBe(201);
		const codigo = r.body.codigo;
		criados.push(codigo);
		const antes = await um(`SELECT VALOR_ICMS_SUB v FROM ${P}_principal.cad_orca WHERE CODIGO = ?`, [codigo]);

		// Com a transação padrão preenchida, a edição continua com a gravada (decisão 6), mesmo que o corpo traga outra
		await parametro(901);
		const itens2 = ITENS.map((i) => (i.sequencia === 1 ? { ...i, quantidade: 20 } : i));
		const e = await enviar('put', `/pedidos_venda/${codigo}`, { produtos: itens2, transacao: 0 });
		expect(e.status).toBe(200);
		const depois = await um(`SELECT TRANSACAO t, VALOR_ICMS_SUB v, TOTAL_GERAL g FROM ${P}_principal.cad_orca WHERE CODIGO = ?`, [codigo]);
		expect(depois.t).toBe(901);
		expect(Number(depois.v)).toBeGreaterThan(Number(antes.v));
		const esperado = await tributacao.calcular(imp.entradaDoCalculo({
			filial: EMPRESA, cliente: 9006, transacao: 901, presenca: imp.presencaParaTela((await um(`SELECT INDICADOR_PRESENCA p FROM ${P}_principal.cad_orca WHERE CODIGO = ?`, [codigo])).p),
			frete: 'C', despesas: {}, produtos: itens2, servicos: [],
		}));
		expect(Number(depois.g)).toBeCloseTo(esperado.total.total, 2);
		const linhas = await sql(`SELECT p.SEQUENCIA s, COUNT(i.ID) n FROM ${P}_principal.pro_orca p LEFT JOIN ${P}_principal.pro_orca_ibscbs i ON i.PRO_ORCA_ID = p.CODIGO
			WHERE p.ORCAMENTO = ? GROUP BY p.SEQUENCIA`, [codigo]);
		expect(linhas.map((l) => Number(l.n))).toEqual([1, 1]);

		// Edição só do cabeçalho (sem listas): os itens gravados são recalculados. TRIBUTOS = N (caixa "Tributos"
		// desmarcada) vai ao cálculo (ponto 14 do fiscal): ICMS, ST, IPI e PIS/COFINS zerados e o IBS/CBS pela regra, gravado
		const semTributos = await enviar('put', `/pedidos_venda/${codigo}`, { tributos: 'N' });
		expect(semTributos.status).toBe(200);
		const zerado = await um(`SELECT TRIBUTOS t, VALOR_ICMS_SUB v, TOTAL_IPI ipi, VALOR_FCPST fst, TOTAL_GERAL g, TOTAL_PRODUTOS tp, DESC_PROD d
			FROM ${P}_principal.cad_orca WHERE CODIGO = ?`, [codigo]);
		expect(zerado.t).toBe('N');
		expect([Number(zerado.v), Number(zerado.ipi), Number(zerado.fst)]).toEqual([0, 0, 0]);
		expect(Number(zerado.g)).toBeCloseTo(Number(zerado.tp) - Number(zerado.d), 2);
		const esperadoSem = await tributacao.calcular(imp.entradaDoCalculo({
			filial: EMPRESA, cliente: 9006, transacao: 901, presenca: imp.presencaParaTela((await um(`SELECT INDICADOR_PRESENCA p FROM ${P}_principal.cad_orca WHERE CODIGO = ?`, [codigo])).p),
			frete: 'C', despesas: {}, produtos: itens2, servicos: [], tributos: false,
		}), { incluirRegras: true });
		expect(Number(zerado.g)).toBeCloseTo(esperadoSem.total.total, 2);
		const regras = await sql(`SELECT REGRA_ICMS r, VALOR_ICMS v, ALIQ_SUBST s FROM ${P}_principal.pro_orca WHERE ORCAMENTO = ?`, [codigo]);
		expect(regras.every((x) => Number(x.r) === 0 && Number(x.v) === 0 && Number(x.s) === 0)).toBe(true);
		const ibs = await sql(`SELECT p.SEQUENCIA s, i.REGRA_IBSCBS_ID regra, i.VALOR_BASE_CALCULO base, i.VALOR_CBS cbs
			FROM ${P}_principal.pro_orca p JOIN ${P}_principal.pro_orca_ibscbs i ON i.PRO_ORCA_ID = p.CODIGO WHERE p.ORCAMENTO = ? ORDER BY p.SEQUENCIA`, [codigo]);
		expect(ibs).toHaveLength(2);
		for (const l of ibs) {
			const calc = esperadoSem.produtos.itens.find((x) => Number(x.sequencia) === l.s);
			const col = imp.linhaIbsCbs(calc.ibscbs);
			expect(l.regra === null ? null : Number(l.regra)).toBe(col.REGRA_IBSCBS_ID);
			expect(Number(l.base)).toBeCloseTo(col.VALOR_BASE_CALCULO, 2);
			expect(Number(l.base)).toBeGreaterThan(0);
			expect(Number(l.cbs)).toBeCloseTo(col.VALOR_CBS, 2);
		}
	});

	test('finalizar com parcelas pelo total da API (com ST) e pedido aprovado sem recálculo ao trocar o frete', async () => {
		const esperado = await tributacao.calcular(imp.entradaDoCalculo({
			filial: EMPRESA, cliente: 9006, transacao: 901, frete: 'C', despesas: {}, produtos: ITENS, servicos: [],
		}));
		const total = Math.round(esperado.total.total * 100) / 100;
		expect(total).toBeGreaterThan(1500); // produtos 1.500 + ST + FCP-ST: o total sem ST (como a web somava) daria 422
		const vencimento = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
		const r = await enviar('post', '/pedidos_venda', corpo({
			transacao: 901, finalizar: true, forma_pagamento_id: 2, parcelas: [{ parcela: 1, valor: total, vencimento, tipo_receb: 2 }],
		}));
		expect(r.status).toBe(201);
		criados.push(r.body.codigo);
		expect(r.body.situacao).toBe('AI');
		const antes = await um(`SELECT VALOR_ICMS_SUB v, TOTAL_GERAL g FROM ${P}_principal.cad_orca WHERE CODIGO = ?`, [r.body.codigo]);
		const e = await enviar('put', `/pedidos_venda/${r.body.codigo}`, { frete: 'F', valor_icms_sub: 1 });
		expect(e.status).toBe(200);
		expect(e.body.aviso).toMatch(/impostos do pedido aprovado não são recalculados/);
		const depois = await um(`SELECT FRETE f, VALOR_ICMS_SUB v, TOTAL_GERAL g FROM ${P}_principal.cad_orca WHERE CODIGO = ?`, [r.body.codigo]);
		expect(depois).toMatchObject({ f: 'F', v: antes.v, g: antes.g });
	});

	test('parâmetro preenchido: orçamento novo sem transação usa a da empresa', async () => {
		await parametro(901);
		const r = await enviar('post', '/pedidos_venda', corpo());
		expect(r.status).toBe(201);
		criados.push(r.body.codigo);
		expect((await um(`SELECT TRANSACAO t FROM ${P}_principal.cad_orca WHERE CODIGO = ?`, [r.body.codigo])).t).toBe(901);
		expect(r.body.avisos_impostos.join(' ')).not.toMatch(/Sem transação/);
		await parametro(null);
	});
});
