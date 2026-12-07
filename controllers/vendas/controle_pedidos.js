const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const colunasGrid = require('../../utils/colunas_grid');
const bancoEmpresa = require('../../utils/banco_empresa');
const pedidoVenda = require('./pedido_venda');
const etapaPedido = require('../../services/vendas/etapa_pedido');

/*
 * Vendas > Controle de pedidos (SAX Web): os pedidos de venda (cad_orca na fase de pedido, sem os cancelados) com a etapa
 * da entrega — Pedido, Faturado, Em trânsito e Entregue — calculada pelas notas de saída e pelo rastreamento
 * (services/vendas/etapa_pedido.js). Quadro (kanban) e lista usam a mesma consulta.
 *
 * Permissões, empresas/setores liberados, "ver de outros vendedores", busca, filtro avançado e colunas são os de
 * Vendas > Pedidos: a consulta é a de controllers/vendas/pedido_venda.js com tela=controle (019.03/019.04 para consultar,
 * 019.09 para ver os pedidos de outros vendedores). A tela só consulta: as ações são as do menu de pedidos (/pedidos_venda).
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const { consultaDaTela, SITUACOES, TIPOS, agora } = pedidoVenda.interno;
const numero = (v) => Number(v) || 0;
const dataSql = (coluna, apelido) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL) AS ${apelido}`;

const ORDENACOES = {
	codigo: 'c.CODIGO', data_cadastro: 'c.DATA_CADASTRO', data_pedido: 'c.DATA_PEDIDO', previsao_entrega: 'c.PREVISAO_ENTREGA',
	cliente: 'cliente_nome', vendedor: 'vendedor_nome', total_geral: 'c.TOTAL_GERAL', situacao: 'c.SITUACAO', empresa: 'c.FILIAL',
	id_interna: 'c.ID_INTERNA', status: 'status_nome', total_produtos: 'c.TOTAL_PRODUTOS', total_servicos: 'c.TOTAL_SERVICOS',
};

function ordenacao(param, catalogo, colunas) {
	try {
		const [o] = JSON.parse(param || '[]');
		const campo = o && (ORDENACOES[o.campo] || colunasGrid.ordemDa(catalogo, colunas, o.campo));
		const dir = String(o && o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (campo) return `${campo} ${dir}, c.CODIGO ${dir}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'c.CODIGO DESC';
}

/** Consulta da tela com tela=controle (a tela não escolhe outra). */
function consultaControle(req, res) {
	req.query.tela = 'controle';
	return consultaDaTela(req, res);
}

/**
 * GET /controle_pedidos — lista (grid e cada coluna do quadro). Filtros de /pedidos_venda (situacao, filial, vendedor,
 * cliente, status, origem, data_tipo/data_inicio/data_fim, texto, avancado, colunas, ordem, offset, limit; -1 = todos)
 * mais projeto, etapa (pedido,faturado,transito,entregue) e ecommerce=S.
 */
module.exports.index = async function (req, res) {
	try {
		const consulta = await consultaControle(req, res);
		if (!consulta) return;
		const { valores, onde, juncoes, catalogoColunas, colunas } = consulta;
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const todos = String(req.query.limit) === '-1';
		const limit = todos ? 50000 : Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);

		const [{ total, valor_total }] = await consultar(
			`SELECT COUNT(*) AS total, COALESCE(SUM(c.TOTAL_GERAL), 0) AS valor_total FROM ${P()}_principal.cad_orca c ${juncoes} WHERE ${onde}`, valores);
		if (req.query.somente_total === '1') return res.json({ total: Number(total), valor_total: numero(valor_total) });

		const linhas = await consultar(`
			SELECT c.CODIGO AS codigo, c.TIPO AS tipo, c.FILIAL AS filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) AS empresa,
			       c.SITUACAO AS situacao, DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro,
			       ${dataSql('c.DATA_PEDIDO', 'data_pedido')}, ${dataSql('c.PREVISAO_ENTREGA', 'previsao_entrega')},
			       c.TOTAL_PRODUTOS AS total_produtos, c.TOTAL_SERVICOS AS total_servicos, c.TOTAL_GERAL AS total_geral,
			       c.CLIENTE AS cliente_codigo, TRIM(cl.NOME) AS cliente_nome, TRIM(cl.APELIDO) AS cliente_apelido, TRIM(cl.CPF) AS cliente_documento,
			       TRIM(cl.CIDADE) AS cliente_cidade, TRIM(cl.ESTADO) AS cliente_uf, TRIM(cl.CELULAR) AS cliente_celular, TRIM(cl.TELEFONE_COM) AS cliente_telefone,
			       c.VENDEDOR AS vendedor_codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) AS vendedor_nome,
			       c.STATUS AS status_codigo, st.DESCRICAO AS status_nome, st.COR AS status_cor,
			       NULLIF(TRIM(c.ID_INTERNA), '') AS id_interna, tp.TIPO AS tipo_pedido_nome, tos.DESCRICAO AS tipo_os_nome,
			       IF(c.DESTACAR = 'S', 'S', 'N') AS destacar, IF(c.PRONTA_ENTREGA = 'S', 'S', 'N') AS pronta_entrega,
			       (SELECT COUNT(*) FROM ${P()}_principal.pro_orca p WHERE p.ORCAMENTO = c.CODIGO) AS itens,
			       (SELECT COUNT(*) FROM ${P()}_principal.ser_orca s WHERE s.ORCAMENTO = c.CODIGO) AS servicos,
			       ${etapaPedido.etapaSql()} AS etapa,
			       ${etapaPedido.selectEntrega()}
			       ${colunasGrid.selectExtra(catalogoColunas, colunas)}
			  FROM ${P()}_principal.cad_orca c ${juncoes}
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
			  LEFT JOIN ${P()}_publico.cad_status st ON st.CODIGO = c.STATUS AND c.STATUS > 0
			  LEFT JOIN ${P()}_publico.tipos_pedidos tp ON tp.CODIGO = c.TIPO_PEDIDO AND c.TIPO_PEDIDO > 0
			  LEFT JOIN ${P()}_publico.tipos_os tos ON tos.CODIGO = c.TIPO_OS AND c.TIPO_OS > 0
			 WHERE ${onde}
			 ORDER BY ${ordenacao(req.query.ordem, catalogoColunas, colunas)}
			 LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });

		const hoje = agora().data;
		res.json({
			total: Number(total),
			valor_total: numero(valor_total),
			data: linhas.map((l) => {
				const p = etapaPedido.prazo(l, hoje);
				return {
					...l,
					tipo_nome: TIPOS[l.tipo] || l.tipo,
					situacao_nome: SITUACOES[l.situacao] || l.situacao,
					etapa_nome: etapaPedido.ETAPAS[l.etapa] || l.etapa,
					total_produtos: numero(l.total_produtos), total_servicos: numero(l.total_servicos), total_geral: numero(l.total_geral),
					itens: Number(l.itens), servicos: Number(l.servicos), notas_qtd: Number(l.notas_qtd),
					previsao: p.previsao, dias_para_entrega: p.dias, prazo: p.prazo,
				};
			}),
		});
	} catch (erro) {
		console.error('Erro ao listar o controle de pedidos:', erro);
		res.status(500).json({ message: 'Erro ao carregar o controle de pedidos.' });
	}
};

/** GET /controle_pedidos/totais — quantidade e valor de cada etapa com os mesmos filtros (sem o de etapa). */
module.exports.totais = async function (req, res) {
	try {
		delete req.query.etapa;
		const consulta = await consultaControle(req, res);
		if (!consulta) return;
		const { valores, onde, juncoes } = consulta;
		const linhas = await consultar(`
			SELECT x.etapa, COUNT(*) AS total, COALESCE(SUM(x.TOTAL_GERAL), 0) AS valor_total
			  FROM (SELECT ${etapaPedido.etapaSql()} AS etapa, c.TOTAL_GERAL FROM ${P()}_principal.cad_orca c ${juncoes} WHERE ${onde}) x
			 GROUP BY x.etapa`, valores);
		const etapas = Object.fromEntries(Object.keys(etapaPedido.ETAPAS).map((k) => [k, { total: 0, valor_total: 0 }]));
		for (const l of linhas) if (etapas[l.etapa]) etapas[l.etapa] = { total: Number(l.total), valor_total: numero(l.valor_total) };
		const total = Object.values(etapas).reduce((s, e) => s + e.total, 0);
		const valorTotal = Object.values(etapas).reduce((s, e) => s + e.valor_total, 0);
		res.json({ total, valor_total: valorTotal, etapas, nomes: etapaPedido.ETAPAS });
	} catch (erro) {
		console.error('Erro ao totalizar o controle de pedidos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os totais do controle de pedidos.' });
	}
};

/**
 * GET /controle_pedidos/:id/entregas — notas de saída do pedido e o rastreamento de cada uma (prévia e "Notas e
 * rastreamento"). O pedido precisa estar visível ao usuário (mesmas regras da listagem); fora disso, 404.
 */
module.exports.entregas = async function (req, res) {
	try {
		const codigo = parseInt(helper.verificarDecodificarPk(req.params.id), 10);
		if (!(codigo > 0)) return res.status(404).json({ message: 'Pedido não encontrado.' });
		req.query = { codigos: String(codigo), situacao: 'todas' };
		const consulta = await consultaControle(req, res);
		if (!consulta) return;
		const { valores, onde, juncoes } = consulta;
		const [r] = await consultar(`SELECT c.CODIGO AS codigo, ${etapaPedido.etapaSql()} AS etapa FROM ${P()}_principal.cad_orca c ${juncoes} WHERE ${onde}`, valores);
		if (!r) return res.status(404).json({ message: 'Pedido não encontrado ou fora das empresas liberadas para você.' });

		const prin = `${P()}_principal`;
		const notas = await consultar(`
			SELECT n.CODIGO AS codigo, n.FILIAL AS filial, NULLIF(TRIM(s.NOME), '') AS serie, n.NUMERO_NF AS numero,
			       ${dataSql('n.DATA_EMISSAO', 'emissao')}, n.SITUACAO_NFE AS situacao_nfe, n.TOTAL_NF AS total,
			       NULLIF(TRIM(n.CHAVE_NFE), '') AS chave
			  FROM ${prin}.cad_nf n
			  LEFT JOIN ${prin}.series s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL
			 WHERE ${etapaPedido.notaValida('n').replace(/c\.CODIGO/g, ':codigo')}
			 ORDER BY n.CODIGO`, { codigo });
		const rastreios = await consultar(`
			SELECT r.CODIGO AS codigo, r.COD_NF AS nota, NULLIF(TRIM(r.COD_RASTREIO), '') AS cod_rastreio,
			       ${dataSql('r.DATA_COLETA', 'data_coleta')}, ${dataSql('r.DATA_PREVISAO_ENTREGA', 'previsao')},
			       ${dataSql('r.DATA_ENTREGA', 'data_entrega')}, NULLIF(TRIM(CAST(r.OBSERVACOES AS CHAR)), '') AS observacoes,
			       NULLIF(TRIM(r.STATUS_ESTOCA), '') AS status_transportadora
			  FROM ${prin}.codigo_rastreamento r
			 WHERE ${etapaPedido.rastreamentoDoPedido('r').replace(/c\.CODIGO/g, ':codigo')}
			 ORDER BY r.CODIGO`, { codigo });
		res.json({
			codigo: r.codigo, etapa: r.etapa, etapa_nome: etapaPedido.ETAPAS[r.etapa] || r.etapa,
			notas: notas.map((n) => ({ ...n, total: numero(n.total), rastreamento: rastreios.filter((x) => Number(x.nota) === Number(n.codigo)) })),
			// Rastreamento gravado só com o pedido (sem nota)
			rastreamento_pedido: rastreios.filter((x) => !Number(x.nota)),
		});
	} catch (erro) {
		console.error('Erro ao consultar as notas e o rastreamento do pedido:', erro);
		res.status(500).json({ message: 'Erro ao carregar as notas e o rastreamento do pedido.' });
	}
};
