/*
 * Compras e Estoque > Montagem > Necessidades de montagem (SAX Web; desktop VENDAS/NecProducao.pas, permissão 335): a
 * conta, sem acesso ao banco. Usada por controllers/compra/necessidade_montagem.js e testada em
 * test/compra/necessidade_montagem.test.js. Decisões em docs/necessidade_montagem/.
 *
 * Uma linha por item de pedido (pedido × sequência) de produto que se monta. Tudo na unidade BASE do produto (fator 1).
 *
 *   Não faturado   = máximo(QTDE_SEPARADA; QUANTIDADE − QTDE_MOV) × FATOR_QTDE           (igual ao desktop)
 *   Já em lote     = Σ(QTDE − PRODUZIDO) dos lotes de montagem ABERTOS com o mesmo pedido e sequência (qualquer setor):
 *                    o que já está sendo montado para este item não é pedido de novo (o desktop não descontava)
 *   Falta do item  = máximo(0; não faturado − já em lote)
 *
 *   Com "Considerar estoque e montagens" (padrão), por produto e setor do pedido:
 *   Estoque real   = fórmula de Parâmetros (FORMULA_ESTOQUE_REAL) no setor, pela mesma rotina da Movimentação de estoque
 *   Livre          = estoque real sem as partes que a conta trata item a item: devolve o "Pedido de venda" (e o
 *                    "Orçamento de venda", quando os orçamentos entram) e tira a "Montagem (produto acabado)", quando a
 *                    fórmula as tem — cada pedido vira uma linha e consome o estoque uma vez só
 *   Montando livre = Σ(QTDE − PRODUZIDO) dos lotes abertos do setor que não são de um item de pedido da conta
 *   Saldo          = livre + montando livre − estoque mínimo (o do produto no setor, quando houver; senão o do cadastro)
 *   O saldo é consumido pelos itens do produto, da previsão de entrega mais antiga para a mais nova (sem previsão por
 *   último; depois a data do pedido, o pedido e a sequência). Todos os pedidos abertos do setor consomem, mesmo os que
 *   os filtros de cliente, vendedor, data, destacados ou texto escondem.
 *   Disponível     = o saldo que sobra para o item (nunca negativo)
 *   Necessidade    = máximo(0; falta do item − disponível)
 *
 *   Sem a opção: necessidade = falta do item (o estoque não entra; o desktop somava o mínimo nesse caso).
 *   Montar (sugestão) = a necessidade, arredondada para cima nas casas da empresa (DECIMAL_PROD_QTDE) ou inteira quando
 *   a unidade não é fracionável.
 *
 * O desktop repetia a mesma necessidade em todos os itens do mesmo produto (estoque real − mínimo em cada linha, sem
 * descontar os itens anteriores) e não via o que já estava em lote para o pedido.
 */

const numero = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
	const t = String(v ?? '').trim();
	if (!t) return 0;
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : 0;
};
const arred = (v, casas = 7) => {
	const m = 10 ** casas;
	return Math.round((numero(v) + Number.EPSILON) * m) / m;
};

/** Situações dos pedidos (cad_orca.SITUACAO) de cada opção da tela. */
const SITUACOES = { aberto: ['AI', 'AP'], parcial: ['FP'], orcamento: ['EA'] };
const SITUACOES_PADRAO = ['aberto', 'parcial'];
// Pedidos que sempre entram na conta do estoque (a fórmula do estoque real reserva estes como "Pedido de venda")
const SITUACOES_RESERVA = ['AI', 'AP', 'FP'];

/** Chave do item de pedido. */
const chave = (pedido, sequencia) => `${numero(pedido)}:${numero(sequencia)}`;

/** Não faturado do item, como o desktop: máximo(separada; quantidade − movimentada) × fator. */
function naoFaturado({ quantidade = 0, qtde_mov = 0, qtde_separada = 0, fator = 1 } = {}) {
	const f = numero(fator) || 1;
	const resto = numero(quantidade) - numero(qtde_mov);
	return arred(Math.max(numero(qtde_separada), resto) * f);
}

/**
 * Estoque real pela fórmula e o "livre" (sem as partes que a conta trata item a item).
 * `componentes` = { chave: quantidade } de estoqueReal.calcularPosicao; `formula.componentes` = [{ chave, sinal, ativo }].
 */
function livre(componentes = {}, formula = { componentes: [] }, { orcamentos = false } = {}) {
	const ativos = (formula.componentes || []).filter((c) => c.ativo);
	const estoqueReal = ativos.reduce((s, c) => s + c.sinal * numero(componentes[c.chave]), 0);
	const tratadas = new Set(['montagem', 'venda', ...(orcamentos ? ['orcamento'] : [])]);
	const partes = ativos.filter((c) => tratadas.has(c.chave)).map((c) => ({ chave: c.chave, sinal: c.sinal, valor: arred(componentes[c.chave]) }));
	const valor = estoqueReal - partes.reduce((s, p) => s + p.sinal * p.valor, 0);
	return { estoque_real: arred(estoqueReal), livre: arred(valor), devolvidas: partes };
}

/** Mínimo que vale: o do produto no setor (> 0) ou o do cadastro. */
function minimo({ produto = 0, setor = 0 } = {}) {
	if (numero(setor) > 0) return { valor: numero(setor), origem: 'setor' };
	return { valor: Math.max(numero(produto), 0), origem: numero(produto) > 0 ? 'produto' : 'sem' };
}

/** Ordem de consumo: previsão mais antiga primeiro (sem previsão por último), data do pedido, pedido, sequência. */
function ordemConsumo(a, b) {
	const pa = a.previsao || '9999-12-31';
	const pb = b.previsao || '9999-12-31';
	if (pa !== pb) return pa < pb ? -1 : 1;
	const da = a.data_pedido || '';
	const db = b.data_pedido || '';
	if (da !== db) return da < db ? -1 : 1;
	return numero(a.pedido) - numero(b.pedido) || numero(a.sequencia) - numero(b.sequencia);
}

/** Sugestão de "Montar": a necessidade arredondada para cima nas casas (ou inteira quando a unidade não é fracionável). */
function sugerirMontar(necessidade, { casas = 7, fracionavel = true } = {}) {
	const n = numero(necessidade);
	if (!(n > 1e-9)) return 0;
	if (!fracionavel) return Math.ceil(n - 1e-9);
	const c = Math.min(Math.max(parseInt(casas, 10) || 0, 0), 7);
	return arred(Math.ceil(n * 10 ** c - 1e-7) / 10 ** c, c);
}

/**
 * Distribui o saldo de UM produto num setor entre os itens dos pedidos.
 *   itens: [{ pedido, sequencia, previsao, data_pedido, nao_faturado, em_lote }]
 *   saldo: { livre, montando_livre, minimo }  (unidade base)
 *   considerar: com estoque e montagens (padrão true)
 * Devolve os itens (na ordem de consumo) com falta, disponivel, necessidade e o saldo inicial.
 */
function distribuir(itens = [], { livre: livreInicial = 0, montando_livre = 0, minimo: min = 0 } = {}, { considerar = true } = {}) {
	const ordenados = [...itens].sort(ordemConsumo);
	let saldo = considerar ? numero(livreInicial) + numero(montando_livre) - numero(min) : 0;
	const inicial = arred(saldo);
	const resultado = ordenados.map((it) => {
		const falta = arred(Math.max(numero(it.nao_faturado) - numero(it.em_lote), 0));
		if (!considerar) return { ...it, falta, disponivel: null, necessidade: falta };
		const disponivel = arred(Math.max(saldo, 0));
		const necessidade = arred(Math.max(falta - disponivel, 0));
		saldo -= falta;
		return { ...it, falta, disponivel, necessidade };
	});
	return { itens: resultado, saldo_inicial: inicial, saldo_final: arred(saldo) };
}

/**
 * Conta completa de um conjunto de itens (todos os produtos e setores). Entrada:
 *   itens: [{ pedido, sequencia, produto, setor, previsao, data_pedido, nao_faturado }]
 *   lotes: [{ lote, produto, setor (ORIGEM do lote), pedido, sequencia, resto (QTDE − PRODUZIDO) }]  (lotes abertos)
 *   posicao(setor, produto) => componentes do estoque real; formula; minimos(setor, produto) => { produto, setor }
 *   opcoes: { considerar, orcamentos }
 * Devolve Map(chave do item => resultado) com nao_faturado, em_lote, falta, estoque_real, montando, minimo, disponivel,
 * necessidade.
 */
function calcular({ itens = [], lotes = [], posicao = () => ({}), formula = { componentes: [] }, minimos = () => ({}), opcoes = {} } = {}) {
	const considerar = opcoes.considerar !== false;
	const daConta = new Set(itens.map((i) => chave(i.pedido, i.sequencia)));
	const emLote = new Map();
	const montandoSetor = new Map(); // `${setor}|${produto}` => { total, livre }
	for (const l of lotes) {
		const resto = Math.max(numero(l.resto), 0);
		if (!resto) continue;
		const k = chave(l.pedido, l.sequencia);
		const ehDoItem = numero(l.pedido) > 0 && daConta.has(k);
		if (ehDoItem) emLote.set(k, arred((emLote.get(k) || 0) + resto));
		const ks = `${numero(l.setor)}|${numero(l.produto)}`;
		const m = montandoSetor.get(ks) || { total: 0, livre: 0 };
		m.total += resto;
		if (!ehDoItem) m.livre += resto;
		montandoSetor.set(ks, m);
	}

	const grupos = new Map();
	for (const it of itens) {
		const ks = `${numero(it.setor)}|${numero(it.produto)}`;
		if (!grupos.has(ks)) grupos.set(ks, []);
		grupos.get(ks).push({ ...it, em_lote: emLote.get(chave(it.pedido, it.sequencia)) || 0 });
	}

	const saida = new Map();
	for (const [ks, lista] of grupos) {
		const [setor, produto] = ks.split('|').map(Number);
		const pos = setor ? posicao(setor, produto) || {} : {};
		const l = livre(pos, formula, { orcamentos: !!opcoes.orcamentos });
		const m = montandoSetor.get(ks) || { total: 0, livre: 0 };
		const mi = minimo(minimos(setor, produto) || {});
		const r = distribuir(lista, { livre: l.livre, montando_livre: m.livre, minimo: mi.valor }, { considerar });
		for (const x of r.itens) {
			saida.set(chave(x.pedido, x.sequencia), {
				nao_faturado: arred(x.nao_faturado), em_lote: arred(x.em_lote), falta: x.falta,
				estoque_real: considerar ? l.estoque_real : null, livre: considerar ? l.livre : null,
				montando: considerar ? arred(m.total) : null, montando_livre: considerar ? arred(m.livre) : null,
				minimo: considerar ? mi.valor : null, minimo_origem: mi.origem,
				disponivel: x.disponivel, necessidade: x.necessidade,
			});
		}
	}
	return saida;
}

module.exports = { SITUACOES, SITUACOES_PADRAO, SITUACOES_RESERVA, chave, naoFaturado, livre, minimo, ordemConsumo, sugerirMontar, distribuir, calcular, numero, arred };
