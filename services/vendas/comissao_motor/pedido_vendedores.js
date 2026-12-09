const b = require('../../financeiro/baixa/banco');
const { calcularPedido } = require('../comissao_calculo/pedido');
const pd = require('./pedido_dados');
const pc = require('./pedido_calculo');

/*
 * Vendedores e comissão do pedido na gravação pela API (web, celular, checklist e aplicativo), como o SAX desktop grava no
 * orçamento/pedido (VENDAS/CadOrcamentos.pas). Decisão 12 do levantamento do Gerador sobre pedido, aprovada em 03/12/2026:
 * docs/comissoes/gravacao_pedido.md.
 *
 *   gravarVendedores(tx, { codigo, vendedor, cliente, usuario, novo }) → { criados, trocado }
 *     vend_orca sempre (com ou sem COMIS_ORC), na transação do pedido (CadOrcamentos 19666-19712):
 *       - registro novo ou sem a lista: 1º o vendedor do pedido, depois o secundário do parâmetro VENDEDOR_SEC (L = usuário
 *         logado, C = vendedor do cliente; 7600-7692) e os associados do vendedor (assoc_vend, InserirAssoc 3082), sem
 *         repetir (InserirVend 2596); COMISSIONADO do cadastro do vendedor;
 *       - com a lista: só o 1º muda quando o vendedor do pedido muda (decisão 4); se o novo já estava mais abaixo na lista,
 *         essa linha sai (o desktop recusa vendedor repetido, LocalizaVendedor 5313).
 *   calcularComissao(codigo, { transaction }) → { calculada, motivo?, avisos }
 *     Só com COMIS_ORC = S: comissão dos itens pelo cálculo do Gerador sobre pedido (comissao_calculo/pedido.js), gravada em
 *     comis_gerorca (itens P/S) e nos totais de vend_orca (CadOrcamentos 19574-19662). As notas já faturadas não mudam: seguem
 *     pelo Gerador. Chamado depois da transação do pedido (decisão 6): se falhar, o pedido fica gravado e a tela avisa.
 *   avisoComissao(codigo, { pedido }) → texto do aviso: calcularComissao sem deixar a falha desfazer o registro.
 */

const n = (v) => Number(v) || 0;
const t = (v) => String(v ?? '').trim().toUpperCase();

/** Parâmetros do sistema usados aqui (colunas que faltam valem o padrão do desktop). */
async function parametros(tx) {
	const [p] = await b.consultar(`SELECT * FROM ${b.PRI()}.parametros LIMIT 1`, {}, tx);
	return { vendedorSec: t(p && p.VENDEDOR_SEC) || 'V', sobrePedido: t(p && p.COMIS_ORC) === 'S' };
}

/** Associados do vendedor (assoc_vend), em profundidade e sem repetir, como InserirAssoc → InserirVend do desktop. */
async function associados(tx, vendedor, vistos) {
	const lista = [];
	const linhas = await b.consultar(`SELECT ASSOCIADO AS a FROM ${b.PUB()}.assoc_vend WHERE VENDEDOR = :vendedor`, { vendedor }, tx).catch(() => []);
	for (const l of linhas) {
		const a = n(l.a);
		if (a <= 0 || vistos.has(a)) continue;
		vistos.add(a);
		lista.push(a);
	}
	return lista;
}

/** Lista do registro novo: vendedor do pedido, secundário do parâmetro e associados. */
async function listaInicial(tx, { vendedor, cliente, usuario }, prm) {
	const vistos = new Set();
	const lista = [];
	const incluir = (c) => { if (c > 0 && !vistos.has(c)) { vistos.add(c); lista.push(c); } };
	incluir(n(vendedor));
	if (prm.vendedorSec === 'L') incluir(n(usuario));
	if (prm.vendedorSec === 'C' && n(cliente)) {
		const [c] = await b.consultar(`SELECT VENDEDOR AS v FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente`, { cliente: n(cliente) }, tx);
		incluir(n(c && c.v));
	}
	if (n(vendedor) > 0) lista.push(...await associados(tx, n(vendedor), vistos));
	return lista;
}

/** COMISSIONADO de cada vendedor (cad_vend), 'S' quando vazio. Só os que existem no cadastro. */
async function cadastro(tx, codigos) {
	if (!codigos.length) return new Map();
	const linhas = await b.consultar(`SELECT CODIGO AS c, COMISSIONADO AS s FROM ${b.PUB()}.cad_vend WHERE CODIGO IN (:codigos)`, { codigos }, tx);
	return new Map(linhas.map((l) => [n(l.c), t(l.s) === 'N' ? 'N' : 'S']));
}

async function gravarVendedores(tx, { codigo, vendedor, cliente = 0, usuario = 0, novo = false }) {
	codigo = n(codigo);
	vendedor = n(vendedor);
	const atuais = novo ? [] : await b.consultar(`SELECT CODIGO AS id, VENDEDOR AS vendedor, SEQ AS seq FROM ${b.PRI()}.vend_orca WHERE ORCAMENTO = :codigo ORDER BY SEQ, CODIGO`,
		{ codigo }, tx);
	if (!atuais.length) {
		const prm = await parametros(tx);
		const lista = await listaInicial(tx, { vendedor, cliente, usuario }, prm);
		const cad = await cadastro(tx, lista);
		const validos = lista.filter((c) => cad.has(c));
		for (const [i, c] of validos.entries()) {
			await b.inserir(`INSERT INTO ${b.PRI()}.vend_orca (ORCAMENTO, VENDEDOR, SEQ, BASE_PROD, COMIS_PROD, BASE_SERV, COMIS_SERV, COMISSIONADO)
				VALUES (:codigo, :vendedor, :seq, 0, 0, 0, 0, :comissionado)`, { codigo, vendedor: c, seq: i + 1, comissionado: cad.get(c) }, tx);
		}
		return { criados: validos.length, trocado: null };
	}
	const primeiro = atuais[0];
	if (vendedor <= 0 || n(primeiro.vendedor) === vendedor) return { criados: 0, trocado: null };
	const cad = await cadastro(tx, [vendedor]);
	if (!cad.has(vendedor)) return { criados: 0, trocado: null };
	const repetidos = atuais.slice(1).filter((x) => n(x.vendedor) === vendedor).map((x) => n(x.id));
	if (repetidos.length) {
		await b.executar(`DELETE FROM ${b.PRI()}.vend_orca WHERE CODIGO IN (:ids)`, { ids: repetidos }, tx);
		await b.executar(`DELETE FROM ${b.PRI()}.comis_gerorca WHERE COD_PED = :codigo AND VEND = :vendedor AND TIPO IN ('P', 'S')`, { codigo, vendedor }, tx);
	}
	await b.executar(`UPDATE ${b.PRI()}.vend_orca SET VENDEDOR = :vendedor, COMISSIONADO = :comissionado WHERE CODIGO = :id`,
		{ vendedor, comissionado: cad.get(vendedor), id: n(primeiro.id) }, tx);
	await b.executar(`UPDATE ${b.PRI()}.comis_gerorca SET VEND = :vendedor WHERE COD_PED = :codigo AND VEND = :de AND TIPO IN ('P', 'S')`,
		{ vendedor, codigo, de: n(primeiro.vendedor) }, tx);
	return { criados: 0, trocado: { de: n(primeiro.vendedor), para: vendedor } };
}

/** Comissão do pedido (COMIS_ORC = S) numa transação própria, ou na recebida. */
async function calcularComissao(codigo, { transaction = null } = {}) {
	codigo = n(codigo);
	return b.emTransacao(transaction, async (tx) => {
		const prm = await parametros(tx);
		if (!prm.sobrePedido) return { calculada: false, motivo: 'faturamento', avisos: [] };
		await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.cad_orca WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, tx);
		const dadosPedido = await pd.leitor(tx).pedido(codigo);
		if (!dadosPedido || !(dadosPedido.vendedores || []).length) return { calculada: false, motivo: 'sem_vendedor', avisos: [] };
		const res = calcularPedido(dadosPedido, { vendedor: 0 });
		const linhas = pc.linhasGerorca(res, dadosPedido.parcelas);
		await gravarLinhas(tx, codigo, linhas, dadosPedido.vendedores);
		return { calculada: true, avisos: [...(res.motivo ? [res.motivo] : []), ...(res.avisos || [])], comissao: linhas.reduce((s, l) => s + n(l.comissao), 0) };
	});
}

/**
 * Comissão do pedido depois de gravado, para quem cria ou altera orçamento, pedido, OS ou contrato pela API (gravação única,
 * duplicar, adendo, renovação e planilha de serviços). Falha não desfaz o registro: vira o aviso para recalcular pelo Gerador
 * (decisão 6). Comissão por parcela sem parcelas só é avisada no pedido (pedido = true). Devolve o aviso ('' sem aviso).
 */
async function avisoComissao(codigo, { pedido = false } = {}) {
	try {
		const r = await calcularComissao(codigo);
		return pedido && r.calculada && r.avisos.includes('pedido_sem_parcelas')
			? 'Comissão por parcela e o pedido não tem parcelas: os itens ficaram sem comissão.' : '';
	} catch (e) {
		console.error(`Erro ao calcular a comissão do pedido ${codigo}:`, e);
		return 'A comissão do pedido não foi calculada: recalcule pelo Gerador de comissões (modo Pedidos).';
	}
}

/** comis_gerorca (itens P/S; as de orçamento e parcela, tipos A/F, ficam) e totais de vend_orca: a gravação do Gerador. */
async function gravarLinhas(tx, codigo, linhas, vendedores) {
	// require tardio: pedido.js carrega o motor do faturamento inteiro
	const { gravarPedido } = require('./pedido');
	await gravarPedido(tx, codigo, linhas, vendedores, 0);
}

module.exports = { gravarVendedores, calcularComissao, avisoComissao, parametros, listaInicial };
