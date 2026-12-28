const b = require('../baixa/banco');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const colunasGrid = require('../../../utils/colunas_grid');
const catalogo = require('../../../controllers/financeiro/link_pagamento_filtros');
const { ErroLink, SITUACOES, METODOS, T, texto, n, BB_SQL, servicoDoLink, slugDoLink, NOMES_SERVICO, textoDoLink, lerLink, JANELA_SERVICO_DIAS } = require('./comum');

/*
 * Consulta dos links de pagamento (TConsultaLinkPagamentoUtils do desktop): listagem com período, situação, busca,
 * filtro avançado, colunas e ordem; contagem por situação (os botões de atalho da tela); detalhe do link com o título
 * vinculado, a composição do agrupamento, o agrupamento do título e o orçamento com os produtos e serviços.
 */

const DE = () => `FROM ${T.link()} L
	LEFT JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = L.CT_RECEB_ID AND L.ORIGEM = 'RECEBER'
	LEFT JOIN ${b.PRI()}.cad_orca O ON O.CODIGO = L.ORCAMENTO_ID AND L.ORIGEM = 'ORCAMENTO'
	LEFT JOIN ${b.PUB()}.cad_clie CR ON CR.CODIGO = R.CLIENTE
	LEFT JOIN ${b.PUB()}.cad_clie CO ON CO.CODIGO = O.CLIENTE`;

const CAMPOS = () => `L.ID AS id, TRIM(L.SLUG) AS slug, TRIM(L.APP) AS app, L.STATUS AS status, L.ORIGEM AS origem, L.AGRUPAMENTO AS agrupamento,
	L.CT_RECEB_ID AS ct_receb_id, IFNULL(L.ORCAMENTO_ID, 0) AS orcamento_id, TRIM(L.NOME_LINK) AS nome_link, TRIM(L.URL) AS url,
	DATE_FORMAT(L.CREATED_AT, '%Y-%m-%d %H:%i:%s') AS criado_em, L.METODO AS metodo, TRIM(L.METODO_TP_RECE) AS metodo_tp_rece, IFNULL(L.PARCELAS, 0) AS parcelas,
	L.VALOR_LINK AS valor_link, L.VALOR_COBRADO AS valor_cobrado, L.TEXTO_QRCODE AS texto_qrcode, IFNULL(L.PIX_ID, 0) AS pix_id,
	L.TIPO AS tipo_link, IFNULL(L.SOLICITACAO_ID, 0) AS solicitacao_id,
	TRIM(R.DOCUMENTO) AS titulo_documento, R.VALOR AS titulo_valor, O.CODIGO AS orcamento_codigo, O.TOTAL_GERAL AS orcamento_valor, O.TIPO AS orcamento_tipo,
	TRIM(COALESCE(CR.NOME, CO.NOME)) AS cliente_nome, COALESCE(R.CLIENTE, O.CLIENTE, 0) AS cliente, COALESCE(R.FILIAL, O.FILIAL, 0) AS empresa_id,
	${catalogo.LIQUIDACAO} AS liquidacao`;

// Ordenação: campo da tela -> expressão (expressaoOrdenacao do desktop)
const ORDENACOES = {
	criado_em: 'L.CREATED_AT', status: 'L.STATUS', tipo: `FIELD(${catalogo.TIPO}, 'gateway', 'bbpay', 'pix')`, origem: 'L.ORIGEM', cliente: 'cliente_nome', nome_link: 'L.NOME_LINK',
	titulo: 'L.CT_RECEB_ID', documento: 'R.DOCUMENTO', orcamento: 'O.CODIGO', valor_link: 'L.VALOR_LINK', valor_cobrado: 'L.VALOR_COBRADO',
	titulo_valor: 'R.VALOR', orcamento_valor: 'O.TOTAL_GERAL', metodo: 'L.METODO', parcelas: 'L.PARCELAS', liquidacao: 'liquidacao', codigo: 'L.ID',
};

function formatar(l) {
	const status = String(l.status || '').toUpperCase();
	const metodo = String(l.metodo || 'NENHUM').toUpperCase();
	const base = { ...l, slug: slugDoLink(l), app: texto(l.app), url: texto(l.url), texto_qrcode: texto(l.texto_qrcode), nome_link: texto(l.nome_link) };
	const servico = servicoDoLink(base);
	const pix = servico === 'pix';
	return {
		id: n(l.id), slug: base.slug, status, situacao: SITUACOES[status] || status, origem: l.origem, agrupamento: l.agrupamento === 'S',
		tipo: NOMES_SERVICO[servico], servico, pix, bbpay: servico === 'bbpay', nome_link: base.nome_link, criado_em: l.criado_em,
		metodo, metodo_descricao: METODOS[metodo] || metodo, parcelas: n(l.parcelas), metodo_tp_rece: texto(l.metodo_tp_rece),
		valor_link: l.valor_link === null ? null : b.r2(l.valor_link), valor_cobrado: l.valor_cobrado === null ? null : b.r2(l.valor_cobrado),
		ct_receb_id: n(l.ct_receb_id), titulo_documento: texto(l.titulo_documento), titulo_valor: l.titulo_valor === null ? null : b.r2(l.titulo_valor),
		orcamento_id: n(l.orcamento_id), orcamento_codigo: n(l.orcamento_codigo), orcamento_os: String(l.orcamento_tipo || '') === '3', orcamento_valor: l.orcamento_valor === null ? null : b.r2(l.orcamento_valor),
		cliente: n(l.cliente), cliente_nome: texto(l.cliente_nome), empresa_id: n(l.empresa_id),
		liquidacao: l.liquidacao || '', liquidacao_descricao: catalogo.LIQUIDACOES[l.liquidacao] || '',
		texto_link: textoDoLink(base),
		...Object.fromEntries(Object.keys(l).filter((k) => k.startsWith('col_')).map((k) => [k, Buffer.isBuffer(l[k]) ? texto(l[k]) : l[k]])),
	};
}

/** Busca rápida (como o desktop): número = código do título ou do orçamento; texto = parte do documento ou do nome do cliente. */
function condicaoTexto(valor, repl) {
	const busca = String(valor || '').trim();
	if (!busca) return null;
	repl.buscaLike = `%${busca.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
	const partes = ['R.DOCUMENTO LIKE :buscaLike', 'COALESCE(CR.NOME, CO.NOME) LIKE :buscaLike', 'L.SLUG LIKE :buscaLike', 'L.NOME_LINK LIKE :buscaLike'];
	if (/^\d+$/.test(busca) && Number(busca) > 0) {
		repl.buscaNumero = Number(busca);
		partes.unshift('L.CT_RECEB_ID = :buscaNumero', 'L.ORCAMENTO_ID = :buscaNumero');
	}
	return `(${partes.join(' OR ')})`;
}

/** Condições comuns da listagem e da contagem (sem a situação). */
async function condicoes(q, { escopo = '', permitido }) {
	const where = ['1 = 1'];
	const repl = {};
	const ini = b.dataValida(q.data_inicial);
	const fim = b.dataValida(q.data_final);
	if (ini) { where.push('L.CREATED_AT >= :ini'); repl.ini = `${ini} 00:00:00`; }
	if (fim) { where.push('L.CREATED_AT <= :fim'); repl.fim = `${fim} 23:59:59`; }
	const busca = condicaoTexto(q.texto, repl);
	if (busca) where.push(busca);
	if (['RECEBER', 'ORCAMENTO'].includes(String(q.origem || '').toUpperCase())) { where.push('L.ORIGEM = :origem'); repl.origem = String(q.origem).toUpperCase(); }
	if (String(q.tipo || '') === 'pix') where.push("(L.APP = 'SICREDI' OR IFNULL(L.PIX_ID, 0) > 0)");
	if (String(q.tipo || '') === 'gateway') where.push(`(L.APP <> 'SICREDI' AND IFNULL(L.PIX_ID, 0) = 0 AND NOT ${BB_SQL})`);
	if (String(q.tipo || '') === 'bbpay') where.push(BB_SQL);
	if (catalogo.LIQUIDACOES[q.liquidacao]) { where.push(`${catalogo.LIQUIDACAO} = :liquidacao`); repl.liquidacao = q.liquidacao; }
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, catalogo.campos(), { permitido });
			if (compilado.sql) where.push(sqlComValores(compilado, (v) => require('../../../databases/sq_financeiro').escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroLink(422, erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { sql: `WHERE ${where.join(' AND ')}${escopo}`, repl };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, L.ID DESC`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, L.ID DESC`;
	} catch (e) { /* ordem inválida: a padrão */ }
	// Como o desktop: os mais recentes primeiro
	return 'L.ID DESC';
}

/**
 * Listagem: data_inicial/data_final (data de criação), situacao (WAITING|SUCCESS|CANCELED), texto, origem, tipo (pix|gateway|bbpay),
 * liquidacao, avancado, colunas, ordem, offset/limit e somente_total. Devolve também `contagem` por situação (com os mesmos
 * filtros, sem a situação), para os botões de atalho.
 */
async function listar(q, { escopo = '', permitido }) {
	const { sql, repl } = await condicoes(q, { escopo, permitido });
	const situacao = SITUACOES[String(q.situacao || '').toUpperCase()] ? String(q.situacao).toUpperCase() : '';
	const comSituacao = situacao ? `${sql} AND L.STATUS = :situacao` : sql;
	if (situacao) repl.situacao = situacao;
	const [{ total }] = await b.consultar(`SELECT COUNT(*) AS total ${DE()} ${comSituacao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) };

	const colunas = catalogo.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(colunas, q.colunas).filter((c) => colunas[c].sql) : [];
	const selectExtras = extras.map((c) => `, ${colunas[c].sql} AS col_${c}`).join('');
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const [linhas, contagem] = await Promise.all([
		b.consultar(`SELECT ${CAMPOS()}${selectExtras} ${DE()} ${comSituacao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl),
		b.consultar(`SELECT L.STATUS AS status, COUNT(*) AS qtd ${DE()} ${sql} GROUP BY L.STATUS`, repl),
	]);
	const porSituacao = Object.fromEntries(contagem.map((c) => [String(c.status).toUpperCase(), Number(c.qtd)]));
	return {
		total: Number(total),
		contagem: {
			todos: contagem.reduce((s, c) => s + Number(c.qtd), 0), WAITING: porSituacao.WAITING || 0, SUCCESS: porSituacao.SUCCESS || 0, CANCELED: porSituacao.CANCELED || 0,
		},
		data: linhas.map(formatar),
	};
}

// ---------- detalhe ----------

async function tituloVinculado(codigo) {
	const [r] = await b.consultar(`SELECT R.CODIGO AS codigo, TRIM(R.DOCUMENTO) AS documento, R.PARCELA AS parcela, R.VALOR AS valor, IFNULL(R.VALOR_PAGO, 0) AS valor_pago,
			DATE_FORMAT(R.DATA_PGTO, '%Y-%m-%d') AS data_pagamento, DATE_FORMAT(R.VENCIMENTO, '%Y-%m-%d') AS vencimento, R.CLIENTE AS cliente,
			TRIM(C.NOME) AS cliente_nome, TRIM(C.CELULAR) AS cliente_celular, IFNULL(R.AGRUP_ORIGEM, 0) AS agrup_origem, IFNULL(R.AGRUP_DESTINO, 0) AS agrup_destino,
			R.FILIAL AS filial
		FROM ${b.FIN()}.ct_receb R LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = R.CLIENTE WHERE R.CODIGO = :codigo`, { codigo: n(codigo) });
	if (!r) return null;
	return {
		...r, documento: texto(r.documento), cliente_nome: texto(r.cliente_nome), cliente_celular: texto(r.cliente_celular), valor: b.r2(r.valor),
		valor_pago: b.r2(r.valor_pago), data_pagamento: b.dataValida(r.data_pagamento), baixado: b.r2(r.valor_pago) > 0,
	};
}

/** Composição do link com agrupamento: títulos de origem e títulos novos (getComposicaoLinkAgrupado). */
async function composicao(linkId) {
	const origens = await b.consultar(`SELECT 'ORIGEM' AS tipo, T.CT_RECEB_ID AS codigo, TRIM(R.DOCUMENTO) AS documento, T.VALOR_ORIGINAL AS valor,
			DATE_FORMAT(R.VENCIMENTO, '%Y-%m-%d') AS vencimento, IFNULL(R.VALOR_PAGO, 0) AS valor_pago
		FROM ${T.titulo()} T LEFT JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = T.CT_RECEB_ID WHERE T.LINK_ID = :id ORDER BY T.ID`, { id: n(linkId) });
	const novos = await b.consultar(`SELECT P.TIPO AS tipo, IFNULL(P.CT_RECEB_ID_GERADO, 0) AS codigo, TRIM(P.DOCUMENTO) AS documento, P.PARCELA AS parcela,
			P.VALOR_NOMINAL AS nominal, P.VALOR_JUROS AS juros, P.VALOR_DESCONTO AS desconto, P.VALOR AS valor, DATE_FORMAT(P.VENCIMENTO, '%Y-%m-%d') AS vencimento,
			TRIM(P.COMPETENCIA) AS competencia, IFNULL(R.VALOR_PAGO, 0) AS valor_pago
		FROM ${T.parcela()} P LEFT JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = P.CT_RECEB_ID_GERADO WHERE P.LINK_ID = :id ORDER BY P.ID`, { id: n(linkId) });
	const limpar = (x) => ({ ...x, documento: texto(x.documento), competencia: texto(x.competencia), valor: b.r2(x.valor), codigo: n(x.codigo), pago: b.r2(x.valor_pago) > 0 });
	return { origens: origens.map(limpar), novos: novos.map(limpar) };
}

/** Títulos do mesmo agrupamento do título (getAgrupamentoDoTitulo): originadores e gerados. */
async function agrupamentoDoTitulo(tit) {
	if (!tit || (!(n(tit.agrup_origem) > 0) && !(n(tit.agrup_destino) > 0))) return [];
	const linhas = await b.consultar(`
		SELECT 'ORIGINADOR' AS tipo, R.CODIGO AS codigo, TRIM(R.DOCUMENTO) AS documento, R.VALOR AS valor, IFNULL(R.VALOR_PAGO, 0) AS valor_pago, DATE_FORMAT(R.VENCIMENTO, '%Y-%m-%d') AS vencimento
		  FROM ${b.FIN()}.ct_receb R WHERE :origem > 0 AND R.AGRUP_DESTINO = :origem AND R.CODIGO <> :codigo
		UNION ALL
		SELECT 'GERADO', R.CODIGO, TRIM(R.DOCUMENTO), R.VALOR, IFNULL(R.VALOR_PAGO, 0), DATE_FORMAT(R.VENCIMENTO, '%Y-%m-%d')
		  FROM ${b.FIN()}.ct_receb R WHERE :destino > 0 AND R.AGRUP_ORIGEM = :destino AND R.CODIGO <> :codigo
		ORDER BY tipo, codigo`, { origem: n(tit.agrup_origem), destino: n(tit.agrup_destino), codigo: n(tit.codigo) });
	return linhas.map((x) => ({ ...x, documento: texto(x.documento), valor: b.r2(x.valor), valor_pago: b.r2(x.valor_pago) }));
}

async function orcamento(codigo) {
	const [o] = await b.consultar(`SELECT O.CODIGO AS codigo, O.FILIAL AS filial, O.CLIENTE AS cliente, TRIM(C.NOME) AS cliente_nome, TRIM(C.CELULAR) AS cliente_celular,
			DATE_FORMAT(O.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro, O.TOTAL_PRODUTOS AS total_produtos, O.TOTAL_SERVICOS AS total_servicos,
			O.TOTAL_GERAL AS total_geral, TRIM(O.SITUACAO) AS situacao
		FROM ${b.PRI()}.cad_orca O LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = O.CLIENTE WHERE O.CODIGO = :codigo`, { codigo: n(codigo) });
	if (!o) return null;
	const [produtos, servicos] = await Promise.all([
		b.consultar(`SELECT O.SEQUENCIA AS sequencia, O.PRODUTO AS produto, TRIM(P.DESCRICAO) AS descricao, O.QUANTIDADE AS quantidade, O.UNITARIO AS unitario,
				O.DESCONTO AS desconto, ((O.QUANTIDADE * O.UNITARIO) - O.DESCONTO) AS total
			FROM ${b.PRI()}.pro_orca O LEFT JOIN ${b.PUB()}.cad_prod P ON P.CODIGO = O.PRODUTO WHERE O.ORCAMENTO = :codigo ORDER BY O.SEQUENCIA`, { codigo: n(codigo) }).catch(() => []),
		b.consultar(`SELECT O.SEQUENCIA AS sequencia, O.SERVICO AS servico, TRIM(S.APLICACAO) AS descricao, O.QUANTIDADE AS quantidade, O.UNITARIO AS unitario,
				O.DESCONTO AS desconto, ((O.QUANTIDADE * O.UNITARIO) - O.DESCONTO) AS total
			FROM ${b.PRI()}.ser_orca O LEFT JOIN ${b.PUB()}.cad_serv S ON S.CODIGO = O.SERVICO WHERE O.ORCAMENTO = :codigo ORDER BY O.SEQUENCIA`, { codigo: n(codigo) }).catch(() => []),
	]);
	const item = (x) => ({ ...x, descricao: texto(x.descricao), quantidade: Number(x.quantidade) || 0, unitario: b.r2(x.unitario), desconto: b.r2(x.desconto), total: b.r2(x.total) });
	return {
		...o, cliente_nome: texto(o.cliente_nome), cliente_celular: texto(o.cliente_celular), situacao: texto(o.situacao), total_produtos: b.r2(o.total_produtos),
		total_servicos: b.r2(o.total_servicos), total_geral: b.r2(o.total_geral), produtos: produtos.map(item), servicos: servicos.map(item),
	};
}

/** Cobrança Pix do link (PIX Sicredi). */
async function cobrancaPix(pixId) {
	if (!(n(pixId) > 0)) return null;
	const [c] = await b.consultar(`SELECT ID AS id, IFNULL(CONTA_RECEBER_ID, 0) AS titulo, PIX_STATUS AS status, PIX_VALOR AS valor, PIX_VALOR_PAGO AS valor_pago,
			DATE_FORMAT(PIX_DATA_EXPIRACAO, '%Y-%m-%d %H:%i:%s') AS expira_em, DATE_FORMAT(PIX_DATA_PAGAMENTO, '%Y-%m-%d %H:%i:%s') AS pago_em,
			DATE_FORMAT(PIX_DATA_ULTIMA_CONSULTA, '%Y-%m-%d %H:%i:%s') AS ultima_consulta, IFNULL(PIX_BAIXADO, 'N') AS baixado, TRIM(IFNULL(PIX_MENSAGEM_ERRO, '')) AS mensagem_erro,
			IFNULL(PIX_TIPO_RECEBIMENTO_ID, 0) AS tipo_recebimento, TRIM(TRANSACTION_ID) AS txid
		FROM ${T.pix()} WHERE ID = :id`, { id: n(pixId) }).catch(() => [null]);
	return c ? { ...c, txid: texto(c.txid), mensagem_erro: texto(c.mensagem_erro), valor: c.valor === null ? null : b.r2(c.valor), baixado: c.baixado === 'S' } : null;
}

/** Diferença em dias entre a criação do link e hoje (janela da liquidação automática do serviço do desktop). */
function diasDesde(dataHora) {
	const d = Date.parse(String(dataHora || '').replace(' ', 'T'));
	return Number.isNaN(d) ? 0 : Math.floor((Date.now() - d) / 86400000);
}

/**
 * Detalhe do link: dados, título vinculado (ou orçamento com itens), composição/agrupamento, cobrança Pix, situação da
 * liquidação e o que a tela pode fazer. `pendencias` vem da efetivação (cartão e dados dos títulos novos).
 */
async function detalhe(id, { escopo = '' } = {}) {
	const link = await lerLink(null, id);
	if (!link) throw new ErroLink(404, `Link de pagamento ${id} não encontrado.`);
	if (escopo) {
		const [visivel] = await b.consultar(`SELECT L.ID ${DE()} WHERE L.ID = :id${escopo}`, { id: link.id });
		if (!visivel) throw new ErroLink(404, `Link de pagamento ${id} não encontrado.`);
	}
	const [linha] = await b.consultar(`SELECT ${CAMPOS()} ${DE()} WHERE L.ID = :id`, { id: link.id });
	const resumo = formatar(linha);
	const tit = link.origem === 'RECEBER' && link.ct_receb_id > 0 ? await tituloVinculado(link.ct_receb_id) : null;
	const orc = link.origem === 'ORCAMENTO' && link.orcamento_id > 0 ? await orcamento(link.orcamento_id) : null;
	const comp = link.agrupamento ? await composicao(link.id) : null;
	const agrup = !link.agrupamento && tit ? await agrupamentoDoTitulo(tit) : [];
	const pix = link.pix ? await cobrancaPix(link.pix_id) : null;
	const celular = (tit && tit.cliente_celular) || (orc && orc.cliente_celular) || '';
	const aguardando = link.status === 'WAITING' && !!link.slug;
	const pendenteLiquidar = link.status === 'SUCCESS' && ['pendente', 'erro'].includes(resumo.liquidacao);
	return {
		...resumo,
		valor_juros: link.valor_juros, valor_desconto: link.valor_desconto, parcelas_pagas: link.parcelas_pagas, nsu: link.nsu, bandeira: link.bandeira,
		status_agrupamento: link.status_agrupamento, agrup_destino: link.agrup_destino, data_efetivacao: link.data_efetivacao, mensagem_erro: link.mensagem_erro,
		url: link.url, texto_qrcode: link.texto_qrcode, linha_digitavel: link.linha_digitavel, solicitacao_id: link.bbpay ? link.solicitacao_id : 0, cartao_conta_id: link.cartao_conta_id, cartao_item: link.cartao_item,
		titulo: tit, orcamento: orc, composicao: comp, agrupamento_titulo: agrup, cobranca_pix: pix, cliente_celular: celular,
		fora_janela_servico: diasDesde(link.criado_em) > JANELA_SERVICO_DIAS,
		pode: {
			atualizar: aguardando || pendenteLiquidar,
			enviar: aguardando && !!celular,
			abrir: aguardando && !link.pix && !!link.url,
			copiar: aguardando && !!textoDoLink(link),
			excluir: link.status !== 'SUCCESS',
		},
	};
}

module.exports = { listar, detalhe, tituloVinculado, composicao, orcamento, cobrancaPix, formatar, condicaoTexto, DE, CAMPOS };
