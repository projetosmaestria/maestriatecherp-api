const banco = require('./banco');
const { num } = require('./numero');
const calc = require('./calculo/devolucao');

/*
 * Leitura do item da nota de origem para a devolução/retorno referenciado (etapa 4). Só leitura no banco.
 *
 * Contrato do item (produtos.js):
 *   { produto, quantidade, ..., origem: { nota: <cad_nf.CODIGO>, item?: <mvto_produtos.ITEM>, movimento?: <mvto_produtos.CODIGO> } }
 * ou, para todos os itens, `opcoes.devolucao.notaOrigem` (cad_nf.NF_DEVOLVIDA). Sem `item`/`movimento`, o item de origem
 * é o primeiro da nota com o mesmo produto (e grade, quando informada) que ainda tem saldo — como o desktop, que liga
 * pela nota e pelo produto (NF.pas l. 7019).
 *
 * Tabelas: mvto_produtos (TIPO 'F', não cancelado) + cad_nf (não cancelada, da mesma empresa), mvto_tributos (PROD_SERV
 * 'P'), mvto_produtos_ibscbs (+ situacao_tributaria_ibscbs para o regime), regras_icms.CTM e regras_fcp (BASE_ALIQUOTA,
 * SOMAR_TOTAL_NOTA) pelo código gravado no item. Já devolvido: soma de mvto_produtos das notas não canceladas com
 * NF_DEVOLVIDA = origem (ou CODIGO_NF_REFERENCIADA = origem no item), por produto e grade, fora a nota `ignorarNota`.
 */

const informado = (v) => v !== undefined && v !== null && v !== '';
const primeiro = (obj, ...nomes) => {
	for (const n of nomes) if (obj && informado(obj[n])) return obj[n];
	return undefined;
};

/** Referência de origem pedida no item (ou a nota de origem do cabeçalho). Pura. */
function referencia(item, notaOrigem) {
	const o = item && (item.origem || item.itemOrigem);
	const nota = Number(primeiro(o || {}, 'nota', 'notaId', 'nota_id')) || Number(primeiro(item || {}, 'notaOrigem', 'nota_origem'))
		|| Number(notaOrigem) || 0;
	if (!(nota > 0)) return null;
	return {
		nota,
		item: Number(primeiro(o || {}, 'item', 'itemId', 'item_id')) || Number(primeiro(item || {}, 'itemOrigem', 'item_origem')) || 0,
		movimento: Number(primeiro(o || {}, 'movimento', 'movimentoId', 'mvto_id')) || 0,
	};
}

const SQL_ITENS = () => `
	SELECT mp.*, n.FILIAL, n.TRANSACAO, n.DATA_EMISSAO AS NOTA_DATA_EMISSAO, ri.CTM AS REGRA_ICMS_CTM,
		rf.BASE_ALIQUOTA AS FCP_BASE_ALIQUOTA, rf.SOMAR_TOTAL_NOTA AS FCP_SOMAR_TOTAL_NOTA
	FROM ${banco.PRI()}.mvto_produtos mp
	JOIN ${banco.PRI()}.cad_nf n ON n.CODIGO = mp.CHAVE_MVTO
	LEFT JOIN ${banco.PUB()}.regras_icms ri ON ri.CODIGO = mp.REGRA_ICMS
	LEFT JOIN ${banco.PUB()}.regras_fcp rf ON rf.CODIGO = mp.REGRA_FCP
	WHERE mp.CHAVE_MVTO IN (:notas) AND mp.TIPO = 'F' AND mp.CANCELADA <> 'S' AND n.CANCELADA = 'N'
		AND (:empresa = 0 OR n.FILIAL = :empresa)
	ORDER BY mp.CHAVE_MVTO, mp.ITEM`;

const SQL_DEVOLVIDAS = () => `
	SELECT COALESCE(NULLIF(mp.CODIGO_NF_REFERENCIADA, 0), n.NF_DEVOLVIDA) AS ORIGEM, mp.PRODUTO, mp.GRADE,
		SUM(mp.QUANTIDADE) AS QUANTIDADE
	FROM ${banco.PRI()}.mvto_produtos mp
	JOIN ${banco.PRI()}.cad_nf n ON n.CODIGO = mp.CHAVE_MVTO
	WHERE mp.TIPO = 'F' AND mp.CANCELADA <> 'S' AND n.CANCELADA = 'N' AND n.CODIGO <> :ignorar
		AND (n.NF_DEVOLVIDA IN (:notas) OR mp.CODIGO_NF_REFERENCIADA IN (:notas))
	GROUP BY ORIGEM, mp.PRODUTO, mp.GRADE`;

/**
 * Carrega o item de origem de cada item da devolução.
 * @param {object} ctx cabeçalho (empresaId)
 * @param {object[]} itens itens da chamada
 * @param {object} [opcoes]
 * @param {object} [opcoes.transaction]
 * @param {number} [opcoes.notaOrigem] nota de origem de todos os itens (cad_nf.NF_DEVOLVIDA)
 * @param {number} [opcoes.ignorarNota] nota sendo editada (fora do já devolvido)
 * @returns {Promise<Array<{ pedido: object|null, origem: object|null, aviso: string|null }>>} um por item, na ordem
 */
async function carregarOrigens(ctx, itens, { transaction = null, notaOrigem = 0, ignorarNota = 0 } = {}) {
	const pedidos = (itens || []).map((it) => referencia(it, notaOrigem));
	const notas = [...new Set(pedidos.filter(Boolean).map((p) => p.nota))];
	if (!notas.length) return pedidos.map(() => ({ pedido: null, origem: null, aviso: null }));

	const empresa = Number(ctx && ctx.empresaId) || 0;
	const linhas = await banco.consultar(SQL_ITENS(), { notas, empresa }, transaction);
	const movimentos = linhas.map((l) => Number(l.CODIGO)).filter((c) => c > 0);
	const [tributos, ibscbs, devolvidas] = await Promise.all([
		banco.consultar(`SELECT * FROM ${banco.PRI()}.mvto_tributos WHERE CHAVE_MVTO IN (:notas) AND PROD_SERV = 'P'`, { notas }, transaction),
		movimentos.length
			? banco.consultar(
				`SELECT x.*, s.REGIME_TRIBUTACAO,
					(SELECT MIN(c.ID) FROM ${banco.PRI()}.classificacao_tributaria_ibscbs c WHERE c.CODIGO = x.CLASSIFICACAO_TRIBUTARIA_IBSCBS) AS CLASSIFICACAO_TRIBUTARIA_ID
				FROM ${banco.PRI()}.mvto_produtos_ibscbs x
				LEFT JOIN ${banco.PRI()}.situacao_tributaria_ibscbs s ON s.ID = x.SITUACAO_TRIBUTARIA_IBSCBS
				WHERE x.MOVIMENTO_PRODUTO_ID IN (:movimentos)`, { movimentos }, transaction)
			: [],
		banco.consultar(SQL_DEVOLVIDAS(), { notas, ignorar: Number(ignorarNota) || 0 }, transaction),
	]);

	const chaveTrib = (nota, item) => `${nota}|${item}`;
	const porTributo = new Map(tributos.map((t) => [chaveTrib(num(t.CHAVE_MVTO), num(t.ITEM)), t]));
	const porIbsCbs = new Map(ibscbs.map((x) => [num(x.MOVIMENTO_PRODUTO_ID), x]));
	const origens = linhas.map((l) => {
		const o = calc.normalizarOrigem(l, { ibscbs: porIbsCbs.get(num(l.CODIGO)) || null });
		o.tributos = porTributo.get(chaveTrib(o.notaId, o.item)) || null;
		return o;
	});

	// Já devolvido por nota × produto × grade, distribuído entre os itens de origem desse produto
	const grupo = (nota, produto, grade) => `${nota}|${produto}|${grade}`;
	const devolvidoPor = new Map(devolvidas.map((d) => [grupo(num(d.ORIGEM), num(d.PRODUTO), num(d.GRADE)), num(d.QUANTIDADE)]));
	const grupos = new Map();
	for (const o of origens) {
		const g = grupo(o.notaId, o.produto, o.grade);
		if (!grupos.has(g)) grupos.set(g, []);
		grupos.get(g).push(o);
	}
	for (const [g, lista] of grupos) calc.distribuirDevolvido(lista, devolvidoPor.get(g) || 0);

	// Resolve cada item, consumindo o saldo dos itens anteriores da mesma chamada
	const consumido = new Map();
	return (itens || []).map((it, i) => {
		const pedido = pedidos[i];
		if (!pedido) return { pedido: null, origem: null, aviso: null };
		const daNota = origens.filter((o) => o.notaId === pedido.nota);
		const produto = Number(primeiro(it, 'produto', 'produto_id', 'produtoId')) || 0;
		const grade = informado(it.grade) ? Number(it.grade) : null;
		let o = null;
		if (pedido.movimento > 0) o = daNota.find((x) => x.movimentoId === pedido.movimento) || null;
		else if (pedido.item > 0) o = daNota.find((x) => x.item === pedido.item) || null;
		else {
			const candidatos = daNota.filter((x) => x.produto === produto && (grade === null || x.grade === grade));
			o = candidatos.find((x) => calc.saldo({ ...x, devolvidaBase: x.devolvidaBase + (consumido.get(x.movimentoId) || 0) }).saldo > 0)
				|| candidatos[0] || null;
		}
		if (!o) {
			const qual = pedido.movimento > 0 ? `movimento ${pedido.movimento}` : (pedido.item > 0 ? `item ${pedido.item}` : `produto ${produto}`);
			return { pedido, origem: null, aviso: `Item ${i + 1}: ${qual} não encontrado na nota de origem ${pedido.nota}: impostos pela busca de regras` };
		}
		if (produto > 0 && o.produto !== produto) {
			return { pedido, origem: null, aviso: `Item ${i + 1}: o item ${o.item} da nota de origem ${pedido.nota} é do produto ${o.produto}, não do ${produto}: impostos pela busca de regras` };
		}
		const antes = consumido.get(o.movimentoId) || 0;
		const quantidade = informado(it.quantidade) ? num(it.quantidade) : null;
		const efetiva = { ...o, devolvidaBase: o.devolvidaBase + antes };
		const qtdeUsada = quantidade !== null ? quantidade : calc.saldo(efetiva).saldo;
		consumido.set(o.movimentoId, antes + qtdeUsada * o.fatorQtde);
		return { pedido, origem: efetiva, aviso: null };
	});
}

module.exports = { carregarOrigens, referencia };
