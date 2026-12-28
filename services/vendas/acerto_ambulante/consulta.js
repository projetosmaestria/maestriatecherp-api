const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const catalogo = require('./catalogo');
const filtroLista = require('../filtro_lista');
const t = require('./tabelas');

/*
 * Leituras do Acerto de Venda Ambulante: opções (setores ativos e as despesas cadastradas em Composição de Venda
 * Ambulante), os produtos do setor com o preço da tabela padrão (ExibirProdSetores do desktop), a lista e o acerto
 * completo.
 */

const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;
const DATA_HORA = (c) => `IF(${c} IS NULL OR ${c} < '1900-01-02', NULL, DATE_FORMAT(${c}, '%Y-%m-%d %H:%i'))`;

/** Setores ativos e despesas cadastradas. */
async function opcoes() {
	const [setores, despesas] = await Promise.all([
		b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PRI()}.setores WHERE ATIVO = 'S' ORDER BY NOME`),
		despesasCadastradas(),
	]);
	return {
		setores: setores.map((s) => ({ codigo: Number(s.codigo), texto: `${String(s.codigo).padStart(3, '0')} / ${s.nome || ''}` })),
		despesas, situacoes: t.SITUACOES, situacoes_padrao: t.SITUACOES_PADRAO, sinais: t.SINAIS_DESPESA,
	};
}

/** Despesas e créditos cadastrados: [{ codigo, descricao, sinal: 'P'|'N' }]. */
async function despesasCadastradas(tr = null) {
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DESPESA) AS descricao, SITUACAO AS sinal FROM ${b.PRI()}.comp_venda_ambulante ORDER BY CODIGO`, {}, tr);
	return linhas.map((l) => ({ codigo: Number(l.codigo), descricao: l.descricao || '', sinal: l.sinal === 'N' ? 'N' : 'P' }));
}

/**
 * Produtos do setor com estoque (prod_setor, sem os ligados por referência) e o preço: o gravado no acerto ou o da
 * tabela de preço padrão. Como o desktop, o produto sem preço na tabela padrão não aparece (a não ser que o acerto já
 * o tenha gravado). Devolve [{ produto, codigo_barras, descricao, estoque, preco, contagem, desconto, gravado }].
 */
async function produtosDoSetor(setor, acerto = 0, tr = null) {
	const linhas = await b.consultar(`SELECT ps.PRODUTO AS produto, TRIM(cp.NUM_FABRICANTE) AS codigo_barras, TRIM(cp.DESCRICAO) AS descricao,
			ps.ESTOQUE AS estoque, pa.CODIGO AS gravado, pa.QUANTIDADE_PROD AS contagem, pa.DESCONTO AS desconto, pa.PRECO_UNIT AS preco_gravado,
			(SELECT pt.PRECO FROM ${b.PUB()}.prod_tabprecos pt INNER JOIN ${b.PUB()}.tab_precos tp ON tp.CODIGO = pt.TABELA AND tp.PADRAO = 'S'
				WHERE pt.PRODUTO = ps.PRODUTO AND pt.LIG_PROD_REFERENCIA = 0 ORDER BY pt.TABELA LIMIT 1) AS preco_tabela
		FROM ${b.PRI()}.prod_setor ps
		INNER JOIN ${b.PUB()}.cad_prod cp ON cp.CODIGO = ps.PRODUTO
		LEFT JOIN ${b.PRI()}.prod_acerto_venda_ambulante pa ON pa.COD_PRODUTO = ps.PRODUTO AND pa.CODIGO_ACERTO = :acerto
		WHERE ps.SETOR = :setor AND ps.ESTOQUE <> 0 AND COALESCE(ps.LIG_COD_REFERENCIA, 0) = 0
		HAVING preco_tabela IS NOT NULL OR gravado IS NOT NULL
		ORDER BY descricao, produto`, { setor: Number(setor) || 0, acerto: Number(acerto) || 0 }, tr);
	return linhas.map((l) => ({
		produto: Number(l.produto), codigo_barras: l.codigo_barras || '', descricao: l.descricao || '', estoque: Number(l.estoque) || 0,
		preco: regras.r2(l.preco_gravado !== null ? l.preco_gravado : l.preco_tabela), gravado: l.gravado !== null,
		contagem: l.gravado !== null ? Number(l.contagem) || 0 : null, desconto: l.gravado !== null ? regras.r2(l.desconto) : 0,
	}));
}

const COLUNAS = `av.CODIGO AS codigo, av.VENDEDOR AS vendedor, TRIM(v.APELIDO) AS vendedor_nome, av.SETOR AS setor, TRIM(s.NOME) AS setor_nome,
	${DATA('av.DATA_CADASTRO')} AS data, ${DATA_HORA('av.DATA_FINALIZADA')} AS finalizado_em, ${DATA_HORA('av.DATA_FATURADA')} AS faturado_em,
	av.SITUACAO AS situacao, av.TOTAL_PRODUTOS AS total_produtos, av.TOTAL_DESCONTOS AS total_descontos, av.TOTAL_LIQUIDO AS total_liquido,
	av.SALDO_FINAL AS saldo_final, av.OBSERVACOES AS observacao`;
const FROM = () => `FROM ${b.PRI()}.acerto_venda_ambulante av
	LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = av.VENDEDOR
	LEFT JOIN ${b.PRI()}.setores s ON s.CODIGO = av.SETOR`;

function paraTela(l) {
	const a = {
		...l, codigo: Number(l.codigo), vendedor: Number(l.vendedor) || 0, setor: Number(l.setor) || 0, observacao: l.observacao || '',
		total_produtos: regras.r2(l.total_produtos), total_descontos: regras.r2(l.total_descontos), total_liquido: regras.r2(l.total_liquido),
		saldo_final: regras.r2(l.saldo_final), situacao_nome: t.SITUACOES[l.situacao] || l.situacao,
	};
	a.acoes = regras.situacao(a);
	return a;
}

const ORDENS = { codigo: 'av.CODIGO', vendedor: 'v.APELIDO', data: 'av.DATA_CADASTRO', saldo_final: 'av.SALDO_FINAL', finalizado_em: 'av.DATA_FINALIZADA', situacao: 'av.SITUACAO' };
function ordem(q) {
	try {
		const o = JSON.parse(q.ordem || '[]')[0];
		const dir = o && String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (o && ORDENS[o.campo]) return `${ORDENS[o.campo]} ${dir}, av.CODIGO ${dir}`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return 'av.CODIGO DESC';
}

/** Catálogo do filtro avançado para a tela. */
const camposFiltro = () => catalogo.campos({ PRI: b.PRI(), PUB: b.PUB() });
const filtros = () => filtroLista.paraTela(camposFiltro(), catalogo.opcoes(), catalogo.ATALHOS);

/** Lista: { total, data, totais: { saldo_final } }. */
async function listar(q = {}) {
	const f = regras.normalizarFiltros(q);
	const { sql, params } = filtroLista.aplicar(regras.condicoesBusca(f), q.avancado, camposFiltro());
	const [cont] = await b.consultar(`SELECT COUNT(*) AS total, COALESCE(SUM(av.SALDO_FINAL), 0) AS saldo ${FROM()} WHERE ${sql}`, params);
	if (filtroLista.somenteTotal(q)) return { total: Number(cont.total) };
	const pedido = Number(q.limit);
	const limite = pedido === -1 ? 20000 : Math.min(Math.max(pedido || 50, 1), 500);
	const linhas = await b.consultar(`SELECT ${COLUNAS} ${FROM()} WHERE ${sql} ORDER BY ${ordem(q)} LIMIT ${limite} OFFSET ${Math.max(Number(q.offset) || 0, 0)}`, params);
	return { total: Number(cont.total), totais: { saldo_final: regras.r2(cont.saldo) }, data: linhas.map(paraTela), filtros: f };
}

/** Cabeçalho do acerto (com trava opcional), ou null. */
async function cabecalho(id, tr = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT ${COLUNAS} ${FROM()} WHERE av.CODIGO = :id AND av.CODIGO <> 0`, { id: Number(id) || 0 }, tr);
	if (l && travar) await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.acerto_venda_ambulante WHERE CODIGO = :id FOR UPDATE`, { id: l.codigo }, tr);
	return l ? paraTela(l) : null;
}

/** Despesas do acerto: todas as cadastradas, com o valor lançado (0 quando não lançada). */
async function despesasDoAcerto(id, tr = null) {
	const [cadastro, lancadas] = await Promise.all([
		despesasCadastradas(tr),
		b.consultar(`SELECT COD_DESPESA AS codigo, VALOR_DESPESA AS valor FROM ${b.PRI()}.comp_acerto_venda_ambulante WHERE CODIGO_ACERTO = :id`, { id: Number(id) || 0 }, tr),
	]);
	const valores = new Map(lancadas.map((l) => [Number(l.codigo), regras.r2(l.valor)]));
	return cadastro.map((d) => ({ ...d, valor: valores.get(d.codigo) || 0 }));
}

/** Acerto completo: cabeçalho, produtos do setor (calculados), despesas e o total das despesas. */
async function ler(id, tr = null) {
	const a = await cabecalho(id, tr);
	if (!a) return null;
	const [produtos, despesas] = await Promise.all([produtosDoSetor(a.setor, a.codigo, tr), despesasDoAcerto(a.codigo, tr)]);
	const calc = regras.calcular({ produtos, despesas });
	return { ...a, produtos: calc.linhas, despesas, total_outros: calc.total_outros };
}

module.exports = { opcoes, filtros, despesasCadastradas, produtosDoSetor, listar, cabecalho, despesasDoAcerto, ler };
