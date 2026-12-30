const b = require('../../financeiro/baixa/banco');
const { r2 } = require('../../../utils/valores');
const { compilar, ErroFiltro } = require('../../../utils/filtro_avancado');
const regras = require('./regras');
const t = require('./tabelas');
const catalogo = require('./catalogo');

/*
 * Consulta do Controle de Sucata: usuário da tela, opções (empresas com o prazo e o "gerar financeiro", última
 * cotação), vendedores e cliente para o formulário, lista com o saldo anterior e o saldo corrido em quantidade, e o
 * detalhe (itens, faturamento, notas referenciadas e títulos a pagar/receber).
 *
 * Diferença de propósito: o desktop apagava e gravava de novo uma linha SALDO_ANTERIOR em lancamento_sucata a cada
 * consulta (de todos os usuários ao mesmo tempo); aqui o saldo anterior é só calculado e nada é gravado.
 */

const banco = () => ({ PRI: b.PRI(), PUB: b.PUB(), FIN: b.FIN() });
const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;
const DATA_HORA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00 00:00:00'), '%Y-%m-%d %H:%i')`;
const BAIXADO = "VALOR_PAGO > 0 AND DATA_PGTO IS NOT NULL AND DATA_PGTO > '0000-00-00'";
const titulos = (bd, alias, filtro = '1 = 1') => `((SELECT COUNT(*) FROM ${bd.FIN}.ct_pagar WHERE LANCAMENTO_SUCATA_ID = ${alias} AND ${filtro})
	+ (SELECT COUNT(*) FROM ${bd.FIN}.ct_receb WHERE LANCAMENTO_SUCATA_ID = ${alias} AND ${filtro}))`;

/** Usuário da tela: { codigo, apelido, prazo_meses, pode }. */
async function usuarioDaTela(codigo, pode) {
	const [u] = await b.consultar(`SELECT TRIM(APELIDO) AS APELIDO, COALESCE(PRAZO_MESES_CONTA_CORRENTE, 0) AS PRAZO FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
	return { codigo: Number(codigo) || 0, apelido: u ? u.APELIDO || '' : '', prazo_meses: u ? Number(u.PRAZO) : 0, pode };
}

/** Última cotação até hoje (TCotacaoSucata.CreateUltima). */
async function cotacaoAtual(transacao = null) {
	const [c] = await b.consultar(`SELECT ${DATA('DATA')} AS data, VALOR AS valor FROM ${b.PRI()}.cotacao_sucata WHERE DATA <= CURDATE() ORDER BY DATA DESC LIMIT 1`, {}, transacao);
	return c ? { data: c.data, valor: r2(c.valor) } : null;
}

/**
 * Empresas liberadas ao usuário (com o prazo de vencimento da sucata e o "gerar financeiro"), a cotação, as opções
 * fixas e o catálogo do filtro avançado (campos e filtros prontos).
 */
async function opcoes(usuario) {
	const [empresas, cotacao] = await Promise.all([
		b.consultar(`SELECT FILIAL AS codigo, TRIM(NOME_REDUZ) AS nome, COALESCE(PRAZO_VENCIMENTO_SUCATA, 0) AS prazo, GERAR_FINANCEIRO_SUCATA AS financeiro
			FROM ${b.PRI()}.empresas ORDER BY FILIAL`),
		cotacaoAtual(),
	]);
	const liberadas = empresas.filter((e) => regras.filialLiberada(usuario.filiais, e.codigo)).map((e) => ({
		codigo: Number(e.codigo), texto: `${String(e.codigo).padStart(2, '0')} - ${e.nome || ''}`, prazo_vencimento: Number(e.prazo) || 0, gerar_financeiro: e.financeiro === 'S',
	}));
	return {
		empresas: liberadas,
		cotacao, tipos_documento: t.TIPOS_DOCUMENTO, movimentos: t.MOVIMENTOS, aceites: t.ACEITES, datas: t.DATAS,
		usuario: { codigo: usuario.codigo, apelido: usuario.apelido, prazo_meses: usuario.prazo_meses }, pode: usuario.pode,
	};
}

/**
 * Vendedores para a busca (texto, offset, limit): no filtro, sem a 464.10, só o próprio usuário; no lançamento
 * (para=lancamento, com a 718.02), todos.
 */
async function vendedores(q, usuario) {
	const c = ['CODIGO > 0'];
	const p = {};
	const todos = q.para === 'lancamento' ? usuario.pode.novo || usuario.pode.alterar : usuario.pode.outros_vendedores;
	if (!todos) { c.push('CODIGO = :eu'); p.eu = usuario.codigo; }
	const busca = String(q.texto ?? '').trim().slice(0, 60);
	if (busca) { c.push('(NOME LIKE :t OR APELIDO LIKE :t OR CODIGO = :cod)'); p.t = `%${busca}%`; p.cod = Number(busca) || -1; }
	if (q.ativo === 'S') c.push("COALESCE(ATIVO, 'S') <> 'N'");
	const limit = Math.min(Math.max(Number(q.limit) || 30, 1), 100);
	const offset = Math.max(0, Number(q.offset) || 0);
	const where = c.join(' AND ');
	const [linhas, [n]] = await Promise.all([
		b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(APELIDO) AS apelido, ATIVO AS ativo FROM ${b.PUB()}.cad_vend WHERE ${where} ORDER BY TRIM(NOME), CODIGO LIMIT ${limit} OFFSET ${offset}`, p),
		b.consultar(`SELECT COUNT(*) AS n FROM ${b.PUB()}.cad_vend WHERE ${where}`, p),
	]);
	return { data: linhas.map((l) => ({ ...l, codigo: Number(l.codigo) })), total: Number(n.n) };
}

/** Cliente com o vendedor dele (o formulário do desktop traz o vendedor do cliente). null se não existe. */
async function cliente(codigo) {
	const [c] = await b.consultar(`SELECT c.CODIGO AS codigo, TRIM(c.NOME) AS nome, c.VENDEDOR AS vendedor, TRIM(v.APELIDO) AS vendedor_nome
		FROM ${b.PUB()}.cad_clie c LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = c.VENDEDOR WHERE c.CODIGO = :c`, { c: Number(codigo) || 0 });
	return c ? { ...c, codigo: Number(c.codigo), vendedor: Number(c.vendedor) || 0, vendedor_nome: c.vendedor_nome || '' } : null;
}

/** Sem a 464.10 só os lançamentos do próprio vendedor (o mesmo limite do filtro do desktop). */
function conferirVendedor(usuario, vendedor) {
	if (!usuario.pode.outros_vendedores && Number(vendedor) !== usuario.codigo) {
		throw regras.erro(403, 'Você só pode ver os lançamentos em que é o vendedor (falta a permissão 464.10 para ver os de outros vendedores).');
	}
}

const FROM_LISTA = (bd) => `FROM ${bd.PRI}.lancamento_sucata ls
	LEFT JOIN ${bd.PRI}.cad_nf nf ON nf.CODIGO = ls.FATURAMENTO_ID
	LEFT JOIN ${bd.PUB}.cad_clie cc ON cc.CODIGO = ls.CLIENTE_ID`;

const COLUNAS = (bd) => `ls.ID AS id, ls.EMPRESA_ID AS empresa, TRIM(e.NOME_REDUZ) AS empresa_nome,
	${DATA('ls.DATA_FATURAMENTO')} AS data_faturamento, ${DATA('DATE(ls.DATA_LANCAMENTO)')} AS data_lancamento,
	${DATA('ls.DATA_VENCIMENTO_ORIGINAL')} AS vencimento_original, ${DATA('ls.DATA_VENCIMENTO_ALTERADO')} AS vencimento_alterado,
	${DATA('COALESCE(ls.DATA_VENCIMENTO_ALTERADO, ls.DATA_VENCIMENTO_ORIGINAL)')} AS vencimento,
	ls.FATURAMENTO_ID AS faturamento_id, nf.NUMERO_NF AS numero_nf, TRIM(s.NOME) AS serie, nf.PEDIDO AS pedido,
	ls.TIPO_DOCUMENTO AS tipo_documento, ls.TIPO_MOVIMENTO AS movimento, ls.QUANTIDADE AS quantidade, ls.VALOR AS valor,
	ls.VALOR_COTACAO AS valor_cotacao, ls.UTILIZAR_COTACAO AS utilizar_cotacao,
	ls.CLIENTE_ID AS cliente, TRIM(cc.NOME) AS cliente_nome, ls.USUARIO_VENDEDOR_ID AS vendedor, TRIM(cv.APELIDO) AS vendedor_nome,
	ls.DESCRICAO AS descricao, ls.OBSERVACAO AS observacao, ls.ACEITE AS aceite,
	ls.USUARIO_ID AS usuario, TRIM(vu.APELIDO) AS usuario_nome, ${DATA_HORA('ls.DATA_HORA_LANCAMENTO')} AS data_hora,
	${titulos(bd, 'ls.ID')} AS titulos, ${titulos(bd, 'ls.ID', BAIXADO)} AS titulos_baixados`;
const JOINS_DETALHE = (bd) => `LEFT JOIN ${bd.PRI}.empresas e ON e.FILIAL = ls.EMPRESA_ID
	LEFT JOIN ${bd.PRI}.series s ON s.CODIGO = nf.SERIE
	LEFT JOIN ${bd.PUB}.cad_vend cv ON cv.CODIGO = ls.USUARIO_VENDEDOR_ID
	LEFT JOIN ${bd.PUB}.cad_vend vu ON vu.CODIGO = ls.USUARIO_ID`;

function paraLinha(l) {
	const linha = {
		...l, id: Number(l.id), empresa: Number(l.empresa) || 0, cliente: Number(l.cliente) || 0, vendedor: Number(l.vendedor) || 0,
		usuario: Number(l.usuario) || 0, faturamento_id: Number(l.faturamento_id) || 0, pedido: Number(l.pedido) || 0,
		quantidade: r2(l.quantidade), valor: r2(l.valor), valor_cotacao: r2(l.valor_cotacao), utilizar_cotacao: l.utilizar_cotacao !== 'N',
		titulos: Number(l.titulos) || 0, titulos_baixados: Number(l.titulos_baixados) || 0,
		tipo_documento_nome: t.TIPOS_DOCUMENTO[l.tipo_documento] || l.tipo_documento, movimento_nome: t.MOVIMENTOS[l.movimento] || l.movimento,
		faturamento: l.numero_nf ? `${l.serie ? `${l.serie}-` : ''}${l.numero_nf}` : '',
		cliente_texto: l.cliente ? `${l.cliente} - ${l.cliente_nome || ''}` : '',
	};
	linha.acoes = regras.situacao(linha);
	return linha;
}

/**
 * Lista: saldo anterior, linhas da página com o saldo corrido (quantidade) e os totais do período. O saldo é
 * calculado sobre todas as linhas filtradas, na ordem cronológica do desktop; a ordem desc só inverte a exibição.
 *
 * agrupar=cliente (relatório por cliente, chamado 52350): as linhas vêm pelo nome do cliente (ordem alfabética) e,
 * dentro de cada um, pela data; o saldo anterior e o saldo corrido são de cada cliente, e `grupos` traz um resumo
 * por cliente na mesma ordem. Os totais gerais não mudam.
 */
async function listar(q, usuario) {
	const f = regras.normalizarFiltros(q, { usuario });
	const bd = banco();
	const cond = regras.condicoes(f, { banco: bd, filiais: usuario.filiais });
	let { sql } = cond;
	const params = { ...cond.params };
	if (q.avancado) {
		// Filtro avançado: só campos do catálogo, valores como parâmetros (fa0, fa1...)
		let compilado;
		try {
			compilado = compilar(q.avancado, catalogo.campos(bd));
		} catch (e) {
			if (e instanceof ErroFiltro) throw regras.erro(422, e.message);
			throw e;
		}
		if (compilado.sql) { sql += ` AND ${compilado.sql}`; Object.assign(params, compilado.repl); }
	}
	if (String(q.somente_total) === '1') {
		const [n] = await b.consultar(`SELECT COUNT(*) AS n ${FROM_LISTA(bd)} WHERE ${sql}`, params);
		return { total: Number(n.n) };
	}
	const ant = regras.condicoesSaldoAnterior(f, { filiais: usuario.filiais });
	const porCliente = q.agrupar === 'cliente';
	const [[anterior], todas, cli] = await Promise.all([
		b.consultar(`SELECT COALESCE(SUM(IF(ls.TIPO_MOVIMENTO = 'CREDITO', ls.QUANTIDADE, -ls.QUANTIDADE)), 0) AS saldo
			FROM ${bd.PRI}.lancamento_sucata ls WHERE ${ant.sql}`, ant.params),
		b.consultar(`SELECT ls.ID AS id, ls.TIPO_MOVIMENTO AS movimento, ls.QUANTIDADE AS quantidade, ls.VALOR AS valor,
			ls.CLIENTE_ID AS cliente, TRIM(cc.NOME) AS cliente_nome ${FROM_LISTA(bd)} WHERE ${sql}
			ORDER BY ${porCliente ? 'TRIM(cc.NOME), ls.CLIENTE_ID, ' : ''}${regras.ordem(f)}`, params),
		f.cliente ? cliente(f.cliente) : null,
	]);
	const saldoAnterior = r2(anterior && anterior.saldo);
	const corrido = regras.saldoCorrido(saldoAnterior, todas);
	let saldosDasLinhas = corrido.saldos;
	let grupos;
	if (porCliente) {
		const anteriores = await b.consultar(`SELECT ls.CLIENTE_ID AS cliente, COALESCE(SUM(IF(ls.TIPO_MOVIMENTO = 'CREDITO', ls.QUANTIDADE, -ls.QUANTIDADE)), 0) AS saldo
			FROM ${bd.PRI}.lancamento_sucata ls WHERE ${ant.sql} GROUP BY ls.CLIENTE_ID`, ant.params);
		const r = regras.saldoPorCliente(todas, new Map(anteriores.map((a) => [Number(a.cliente) || 0, Number(a.saldo) || 0])));
		saldosDasLinhas = r.saldos;
		grupos = r.grupos;
	}
	const ordem = todas.map((l, i) => ({ id: Number(l.id), saldo: saldosDasLinhas[i] }));
	if (!porCliente && regras.direcao(q) === 'desc') ordem.reverse();
	const limit = Number(q.limit) === -1 ? -1 : Math.min(Math.max(Number(q.limit) || 50, 1), 500);
	const offset = Math.max(0, Number(q.offset) || 0);
	const pagina = limit === -1 ? ordem : ordem.slice(offset, offset + limit);
	let linhas = [];
	if (pagina.length) {
		const det = await b.consultar(`SELECT ${COLUNAS(bd)} ${FROM_LISTA(bd)} ${JOINS_DETALHE(bd)} WHERE ls.ID IN (:ids)`, { ids: pagina.map((x) => x.id) });
		const porId = new Map(det.map((d) => [Number(d.id), d]));
		linhas = pagina.filter((x) => porId.has(x.id)).map((x) => ({ ...paraLinha(porId.get(x.id)), saldo: x.saldo }));
	}
	const { saldos, final, ...totais } = corrido;
	return { total: ordem.length, data: linhas, saldo_anterior: saldoAnterior, totais: { ...totais, saldo_final: final }, cliente: cli, filtros: f, ...(grupos ? { grupos } : {}) };
}

/** Lançamento cru para a gravação (com os títulos), com trava opcional. null se não existe. */
async function lancamento(id, transacao = null, { travar = false } = {}) {
	const bd = banco();
	const [l] = await b.consultar(`SELECT ls.ID AS id, ls.EMPRESA_ID AS empresa, ls.CLIENTE_ID AS cliente, ls.USUARIO_VENDEDOR_ID AS vendedor,
		ls.TIPO_DOCUMENTO AS tipo_documento, ls.TIPO_MOVIMENTO AS movimento, ls.QUANTIDADE AS quantidade, ls.VALOR AS valor,
		ls.VALOR_COTACAO AS valor_cotacao, ls.UTILIZAR_COTACAO AS utilizar_cotacao, ${DATA('DATE(ls.DATA_LANCAMENTO)')} AS data,
		${DATA('ls.DATA_VENCIMENTO_ORIGINAL')} AS vencimento_original, ${DATA('ls.DATA_VENCIMENTO_ALTERADO')} AS vencimento,
		ls.DESCRICAO AS descricao, ls.OBSERVACAO AS observacao, ls.ACEITE AS aceite,
		${titulos(bd, 'ls.ID')} AS titulos, ${titulos(bd, 'ls.ID', BAIXADO)} AS titulos_baixados
		FROM ${bd.PRI}.lancamento_sucata ls WHERE ls.ID = :id AND ls.TIPO_DOCUMENTO <> '${t.SALDO_ANTERIOR}'${travar ? ' FOR UPDATE' : ''}`, { id: Number(id) || 0 }, transacao);
	if (!l) return null;
	return {
		...l, id: Number(l.id), empresa: Number(l.empresa) || 0, cliente: Number(l.cliente) || 0, vendedor: Number(l.vendedor) || 0,
		quantidade: r2(l.quantidade), valor: r2(l.valor), valor_cotacao: r2(l.valor_cotacao), utilizar_cotacao: l.utilizar_cotacao !== 'N',
		titulos: Number(l.titulos) || 0, titulos_baixados: Number(l.titulos_baixados) || 0, descricao: l.descricao || '', observacao: l.observacao || '',
	};
}

/** Notas (faturamento e referenciadas), no formato das abas do desktop. */
async function notas(bd, onde, params) {
	const linhas = await b.consultar(`SELECT nf.CODIGO AS codigo, CONCAT(COALESCE(TRIM(s.NOME), ''), '-', nf.NUMERO_NF) AS numero,
		CONCAT(nf.TRANSACAO, ' - ', COALESCE(TRIM(tr.NOME), '')) AS transacao, ${DATA('nf.DATA_EMISSAO')} AS emissao,
		IF(nf.CLI_FOR = 'C', CONCAT(nf.CODIGO_CLI_FOR, ' - ', COALESCE(TRIM(c.NOME), '')), CONCAT(nf.CODIGO_CLI_FOR, ' - ', COALESCE(TRIM(f.RAZAO_SOCIAL), ''))) AS cliente_fornecedor,
		nf.VALOR_FRETE AS valor_frete, nf.TOTAL_NF AS total, nf.PEDIDO AS pedido
		FROM ${bd.PRI}.cad_nf nf
		LEFT JOIN ${bd.PRI}.series s ON s.CODIGO = nf.SERIE
		LEFT JOIN ${bd.PRI}.transacoes tr ON tr.CODIGO = nf.TRANSACAO
		LEFT JOIN ${bd.PUB}.cad_clie c ON nf.CLI_FOR = 'C' AND c.CODIGO = nf.CODIGO_CLI_FOR
		LEFT JOIN ${bd.PUB}.cad_forn f ON nf.CLI_FOR = 'F' AND f.CODIGO = nf.CODIGO_CLI_FOR
		WHERE ${onde} ORDER BY nf.CODIGO`, params);
	return linhas.map((n) => ({ ...n, codigo: Number(n.codigo), valor_frete: r2(n.valor_frete), total: r2(n.total), pedido: Number(n.pedido) || 0 }));
}

/** Detalhe (as abas do desktop): itens (produto e sucata), faturamento, notas referenciadas, títulos e observação. */
async function detalhe(id, usuario) {
	const bd = banco();
	const [l] = await b.consultar(`SELECT ${COLUNAS(bd)} ${FROM_LISTA(bd)} ${JOINS_DETALHE(bd)} WHERE ls.ID = :id AND ls.TIPO_DOCUMENTO <> '${t.SALDO_ANTERIOR}'`, { id: Number(id) || 0 });
	if (!l || !regras.filialLiberada(usuario.filiais, l.empresa)) throw regras.erro(404, 'Lançamento não encontrado.');
	conferirVendedor(usuario, l.vendedor);
	const linha = paraLinha(l);
	const [itens, faturamento, referenciados, parcelas] = await Promise.all([
		b.consultar(`SELECT i.PRODUTO_ID AS produto, TRIM(p.DESCRICAO) AS produto_nome, i.PRODUTO_SUCATA_ID AS sucata, TRIM(ps.DESCRICAO) AS sucata_nome,
			i.QUANTIDADE AS quantidade, i.VALOR AS valor
			FROM ${bd.PRI}.item_lancamento_sucata i
			LEFT JOIN ${bd.PUB}.cad_prod p ON p.CODIGO = i.PRODUTO_ID LEFT JOIN ${bd.PUB}.cad_prod ps ON ps.CODIGO = i.PRODUTO_SUCATA_ID
			WHERE i.LANCAMENTO_SUCATA_ID = :id ORDER BY i.ID`, { id: linha.id }),
		linha.faturamento_id ? notas(bd, 'nf.CODIGO = :nf', { nf: linha.faturamento_id }) : [],
		linha.faturamento_id ? notas(bd, `nf.CODIGO IN (SELECT fr.REFERENCIADO FROM ${bd.PRI}.fatur_refer fr
			INNER JOIN ${bd.PRI}.cad_nf nff ON nff.CODIGO = fr.REFERENCIADOR INNER JOIN ${bd.PRI}.transacoes tf ON tf.CODIGO = nff.TRANSACAO
			WHERE fr.REFERENCIADOR = :nf AND tf.TIPO = 'H')`, { nf: linha.faturamento_id }) : [],
		b.consultar(`SELECT 'pagar' AS tipo, CODIGO AS codigo, DOCUMENTO AS documento, PARCELA AS parcela, VALOR AS valor, ${DATA('VENCIMENTO')} AS vencimento,
				VALOR_PAGO AS valor_pago, ${DATA('DATA_PGTO')} AS data_pagamento FROM ${bd.FIN}.ct_pagar WHERE LANCAMENTO_SUCATA_ID = :id
			UNION ALL SELECT 'receber', CODIGO, DOCUMENTO, PARCELA, VALOR, ${DATA('VENCIMENTO')}, VALOR_PAGO, ${DATA('DATA_PGTO')}
				FROM ${bd.FIN}.ct_receb WHERE LANCAMENTO_SUCATA_ID = :id ORDER BY 2`, { id: linha.id }),
	]);
	return {
		lancamento: linha,
		itens: itens.map((i) => ({ ...i, produto: Number(i.produto), sucata: Number(i.sucata), quantidade: r2(i.quantidade), valor: r2(i.valor) })),
		faturamento: faturamento[0] || null,
		referenciados,
		titulos: parcelas.map((p) => ({ ...p, codigo: Number(p.codigo), valor: r2(p.valor), valor_pago: r2(p.valor_pago), baixado: Number(p.valor_pago) > 0 && !!p.data_pagamento })),
	};
}

module.exports = { usuarioDaTela, cotacaoAtual, opcoes, vendedores, cliente, conferirVendedor, listar, lancamento, detalhe };
