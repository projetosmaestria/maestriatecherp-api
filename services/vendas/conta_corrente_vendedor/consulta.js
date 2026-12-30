const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const catalogo = require('./catalogo');
const filtroLista = require('../filtro_lista');
const t = require('./tabelas');

/*
 * Consulta da Conta Corrente do Vendedor: o usuário da tela (departamento e prazo), as opções, o vendedor com o saldo
 * atual e o limite, a lista com o saldo anterior e o saldo corrido, e o detalhe do lançamento (produtos, frete,
 * faturamento e notas referenciadas).
 *
 * Diferença de propósito: o desktop apagava e gravava de novo uma linha SALDO_ANTERIOR em lancamento_conta_corrente a
 * cada consulta (de todos os usuários ao mesmo tempo); aqui o saldo anterior é só calculado e nada é gravado.
 */

const banco = () => ({ PRI: b.PRI(), PUB: b.PUB() });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const DATA = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;
const DATA_HORA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00 00:00:00'), '%Y-%m-%d %H:%i')`;

/** Usuário da tela: { codigo, apelido, departamento, prazo_meses, pode } (pode = permissões já conferidas no controller). */
async function usuarioDaTela(codigo, pode) {
	const [u] = await b.consultar(`SELECT CODIGO, TRIM(APELIDO) AS APELIDO, COALESCE(DEPARTAMENTO_ID, 0) AS DEP, COALESCE(PRAZO_MESES_CONTA_CORRENTE, 0) AS PRAZO
		FROM ${b.PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
	return { codigo: Number(codigo) || 0, apelido: u ? u.APELIDO || '' : '', departamento: u ? Number(u.DEP) : 0, prazo_meses: u ? Number(u.PRAZO) : 0, pode };
}

/** Departamento que restringe a lista ("todos os vendedores" sem a 464.15), ou null. */
const departamentoRestrito = (usuario) => (usuario.pode.todos_departamentos ? null : usuario.departamento);

/** Vendedor com o saldo atual e o limite negativo; null se não existe. */
async function vendedor(codigo) {
	const [v] = await b.consultar(`SELECT CODIGO, TRIM(APELIDO) AS APELIDO, TRIM(NOME) AS NOME, COALESCE(DEPARTAMENTO_ID, 0) AS DEP,
		COALESCE(SALDO_CONTA_CORRENTE, 0) AS SALDO, COALESCE(LIMITE_CONTA_CORRENTE_NEGATIVO, 0) AS LIMITE
		FROM ${b.PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
	if (!v) return null;
	return {
		codigo: Number(v.CODIGO), apelido: v.APELIDO || v.NOME || '', nome: v.NOME || '', departamento: Number(v.DEP),
		saldo: r2(v.SALDO), limite: r2(Math.abs(Number(v.LIMITE) || 0)),
	};
}

/**
 * Confere se o usuário pode ver a conta corrente do vendedor: o próprio sempre; outros com a 464.10; de outro
 * departamento só com a 464.15 (o desktop trocava o vendedor de outro departamento por "todos").
 */
async function conferirVendedor(usuario, codigo) {
	if (!codigo || codigo === usuario.codigo) return codigo ? vendedor(codigo) : null;
	if (!usuario.pode.outros_vendedores) throw regras.erro(403, 'Você só pode ver a sua conta corrente (falta a permissão 464.10 para ver a de outros vendedores).');
	const v = await vendedor(codigo);
	if (!v) throw regras.erro(404, `Vendedor ${codigo} não encontrado.`);
	if (departamentoRestrito(usuario) !== null && v.departamento !== usuario.departamento) {
		throw regras.erro(403, 'Este vendedor é de outro departamento (falta a permissão 464.15 para ver vendedores de todos os departamentos).');
	}
	return v;
}

/**
 * Vendedores que o usuário pode escolher (busca do modal: texto, offset, limit): todos com a 464.15, senão só os do
 * departamento do usuário; sem a 464.10, só ele mesmo. Devolve { data: [{ codigo, nome, apelido, ativo }], total }.
 */
async function vendedores(q, usuario) {
	const c = ['CODIGO > 0'];
	const p = {};
	if (!usuario.pode.outros_vendedores) { c.push('CODIGO = :eu'); p.eu = usuario.codigo; } else if (departamentoRestrito(usuario) !== null) {
		c.push('COALESCE(DEPARTAMENTO_ID, 0) = :dep'); p.dep = usuario.departamento;
	}
	const textoBusca = String(q.texto ?? '').trim().slice(0, 60);
	if (textoBusca) {
		c.push('(NOME LIKE :t OR APELIDO LIKE :t OR CODIGO = :cod)'); p.t = `%${textoBusca}%`; p.cod = Number(textoBusca) || -1;
	}
	if (q.ativo === 'S') c.push("COALESCE(ATIVO, 'S') <> 'N'");
	const limit = Math.min(Math.max(Number(q.limit) || 30, 1), 100);
	const offset = Math.max(0, Number(q.offset) || 0);
	const where = c.join(' AND ');
	const [linhas, [n]] = await Promise.all([
		b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(APELIDO) AS apelido, ATIVO AS ativo FROM ${b.PUB()}.cad_vend WHERE ${where}
			ORDER BY TRIM(NOME), CODIGO LIMIT ${limit} OFFSET ${offset}`, p),
		b.consultar(`SELECT COUNT(*) AS n FROM ${b.PUB()}.cad_vend WHERE ${where}`, p),
	]);
	return { data: linhas.map((l) => ({ ...l, codigo: Number(l.codigo) })), total: Number(n.n) };
}

/** Empresas (filiais) e as opções fixas do filtro e do lançamento. */
async function opcoes(usuario) {
	const empresas = await b.consultar(`SELECT FILIAL AS codigo, TRIM(NOME_REDUZ) AS nome FROM ${b.PRI()}.empresas ORDER BY FILIAL`);
	return {
		empresas: empresas.map((e) => ({ codigo: Number(e.codigo), texto: `${String(e.codigo).padStart(2, '0')} - ${e.nome || ''}` })),
		tipos_documento: t.TIPOS_DOCUMENTO, movimentos: t.MOVIMENTOS, aceites: t.ACEITES, datas: t.DATAS, valor_maximo: t.VALOR_MAXIMO,
		usuario: { codigo: usuario.codigo, apelido: usuario.apelido, prazo_meses: usuario.prazo_meses },
		pode: usuario.pode,
	};
}

/** Catálogo do filtro avançado para a tela (`daTela` = opcoes()). */
const filtros = (daTela) => filtroLista.paraTela(catalogo.campos(banco()), catalogo.opcoes(daTela.empresas), catalogo.ATALHOS);

const FROM_LISTA = (bd) => `FROM ${bd.PRI}.lancamento_conta_corrente lcc
	LEFT JOIN ${bd.PRI}.cad_nf nf ON nf.CODIGO = lcc.FATURAMENTO_ID
	LEFT JOIN ${bd.PUB}.cad_clie cc ON nf.CLI_FOR = 'C' AND cc.CODIGO = nf.CODIGO_CLI_FOR
	LEFT JOIN ${bd.PUB}.cad_forn cf ON nf.CLI_FOR = 'F' AND cf.CODIGO = nf.CODIGO_CLI_FOR`;

/** Saldo anterior (aceitos antes do início, da empresa e do vendedor filtrados), como getValorSaldoAnterior do desktop. */
async function saldoAnterior(f, departamento) {
	const c = ["lcc.ACEITE = 'S'", "lcc.TIPO_MOVIMENTO IN ('CREDITO', 'DEBITO')", 'COALESCE(lcc.DATA_FATURAMENTO, DATE(lcc.DATA_LANCAMENTO)) < :de'];
	const p = { de: f.de };
	if (f.empresa) { c.push('COALESCE(lcc.EMPRESA_ID, 0) = :empresa'); p.empresa = f.empresa; }
	if (f.vendedor) { c.push('lcc.USUARIO_VENDEDOR_ID = :vendedor'); p.vendedor = f.vendedor; } else if (departamento !== null) {
		c.push(`lcc.USUARIO_VENDEDOR_ID IN (SELECT CODIGO FROM ${b.PUB()}.cad_vend WHERE DEPARTAMENTO_ID = :departamento)`); p.departamento = departamento;
	}
	const [r] = await b.consultar(`SELECT COALESCE(SUM(IF(lcc.TIPO_MOVIMENTO = 'CREDITO', lcc.VALOR, -lcc.VALOR)), 0) AS saldo
		FROM ${b.PRI()}.lancamento_conta_corrente lcc WHERE ${c.join(' AND ')}`, p);
	return r2(r && r.saldo);
}

/** Colunas da linha da grid (e do detalhe). */
const COLUNAS = (bd) => `lcc.ID AS id, lcc.EMPRESA_ID AS empresa, TRIM(e.NOME_REDUZ) AS empresa_nome,
	${DATA('lcc.DATA_FATURAMENTO')} AS data_faturamento, ${DATA('lcc.DATA_LANCAMENTO')} AS data_lancamento,
	lcc.FATURAMENTO_ID AS faturamento_id, nf.NUMERO_NF AS numero_nf, TRIM(s.NOME) AS serie, nf.PEDIDO AS pedido,
	lcc.TIPO_DOCUMENTO AS tipo_documento, lcc.TIPO_MOVIMENTO AS movimento, lcc.VALOR AS valor,
	lcc.USUARIO_VENDEDOR_ID AS vendedor, TRIM(cv.APELIDO) AS vendedor_nome,
	lcc.DESCRICAO AS descricao, lcc.OBSERVACAO AS observacao, lcc.ACEITE AS aceite, lcc.VERIFICACAO_FINANCEIRA AS verificacao_financeira,
	lcc.USUARIO_ID AS usuario, TRIM(vu.APELIDO) AS usuario_nome, ${DATA_HORA('lcc.DATA_HORA_LANCAMENTO')} AS data_hora,
	nf.CLI_FOR AS cli_for, nf.CODIGO_CLI_FOR AS cli_for_codigo, IF(nf.CLI_FOR = 'C', TRIM(cc.NOME), TRIM(cf.RAZAO_SOCIAL)) AS cli_for_nome,
	lcc.CLIENTE_ID AS cliente, lcc.FORNECEDOR_TRANSPORTADOR_ID AS fornecedor`;
const JOINS_DETALHE = (bd) => `LEFT JOIN ${bd.PRI}.empresas e ON e.FILIAL = lcc.EMPRESA_ID
	LEFT JOIN ${bd.PRI}.series s ON s.CODIGO = nf.SERIE
	LEFT JOIN ${bd.PUB}.cad_vend cv ON cv.CODIGO = lcc.USUARIO_VENDEDOR_ID
	LEFT JOIN ${bd.PUB}.cad_vend vu ON vu.CODIGO = lcc.USUARIO_ID`;

function paraLinha(l) {
	const linha = {
		...l, id: Number(l.id), valor: r2(l.valor), empresa: Number(l.empresa) || 0, vendedor: Number(l.vendedor) || 0, usuario: Number(l.usuario) || 0,
		faturamento_id: Number(l.faturamento_id) || 0, tipo_documento_nome: t.TIPOS_DOCUMENTO[l.tipo_documento] || l.tipo_documento,
		movimento_nome: t.MOVIMENTOS[l.movimento] || l.movimento,
		cliente_fornecedor: l.cli_for_codigo ? `${l.cli_for_codigo} - ${l.cli_for_nome || ''}` : '',
		faturamento: l.numero_nf ? `${l.serie ? `${l.serie}-` : ''}${l.numero_nf}` : '',
	};
	linha.acoes = regras.situacao(linha);
	return linha;
}

/**
 * Lista: o saldo anterior, as linhas da página com o saldo corrido e os totais do período (créditos, débitos e saldo
 * final). O saldo é calculado sobre todas as linhas filtradas, na ordem da data e do código (a do desktop); a ordem
 * desc só inverte a exibição.
 */
async function listar(q, usuario) {
	const f = regras.normalizarFiltros(q, { usuario });
	const vend = await conferirVendedor(usuario, f.vendedor);
	const departamento = f.vendedor ? null : departamentoRestrito(usuario);
	const bd = banco();
	const { sql, params } = filtroLista.aplicar(regras.condicoes(f, { departamento, banco: bd }), q.avancado, catalogo.campos(bd));
	if (filtroLista.somenteTotal(q)) {
		const [cont] = await b.consultar(`SELECT COUNT(*) AS n ${FROM_LISTA(bd)} WHERE ${sql}`, params);
		return { total: Number(cont.n) };
	}
	const data = regras.expressaoData(f);
	const [anterior, todas] = await Promise.all([
		saldoAnterior(f, departamento),
		b.consultar(`SELECT lcc.ID AS id, lcc.TIPO_MOVIMENTO AS movimento, lcc.VALOR AS valor ${FROM_LISTA(bd)} WHERE ${sql} ORDER BY ${data}, lcc.ID`, params),
	]);
	const corrido = regras.saldoCorrido(anterior, todas);
	const ordem = todas.map((l, i) => ({ id: Number(l.id), saldo: corrido.saldos[i] }));
	if (regras.direcao(q) === 'desc') ordem.reverse();
	const limit = Number(q.limit) === -1 ? -1 : Math.min(Math.max(Number(q.limit) || 50, 1), 500);
	const offset = Math.max(0, Number(q.offset) || 0);
	const pagina = limit === -1 ? ordem : ordem.slice(offset, offset + limit);
	let linhas = [];
	if (pagina.length) {
		const detalhes = await b.consultar(`SELECT ${COLUNAS(bd)} ${FROM_LISTA(bd)} ${JOINS_DETALHE(bd)} WHERE lcc.ID IN (:ids)`, { ids: pagina.map((x) => x.id) });
		const porId = new Map(detalhes.map((d) => [Number(d.id), d]));
		linhas = pagina.filter((x) => porId.has(x.id)).map((x) => ({ ...paraLinha(porId.get(x.id)), saldo: x.saldo }));
	}
	return {
		total: ordem.length, data: linhas, saldo_anterior: anterior,
		totais: { creditos: corrido.creditos, debitos: corrido.debitos, saldo_final: corrido.final },
		vendedor: vend, filtros: f,
	};
}

/** Lançamento cru (para a gravação), com trava opcional. null se não existe. */
async function lancamento(id, transacao = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT ID AS id, EMPRESA_ID AS empresa, USUARIO_VENDEDOR_ID AS vendedor, TIPO_DOCUMENTO AS tipo_documento,
		TIPO_MOVIMENTO AS movimento, VALOR AS valor, ${DATA('DATA_LANCAMENTO')} AS data, DESCRICAO AS descricao, OBSERVACAO AS observacao,
		ACEITE AS aceite, VERIFICACAO_FINANCEIRA AS verificacao_financeira
		FROM ${b.PRI()}.lancamento_conta_corrente WHERE ID = :id AND TIPO_DOCUMENTO <> '${t.SALDO_ANTERIOR}'${travar ? ' FOR UPDATE' : ''}`, { id: Number(id) || 0 }, transacao);
	return l ? { ...l, id: Number(l.id), empresa: Number(l.empresa) || 0, vendedor: Number(l.vendedor) || 0, valor: r2(l.valor), observacao: l.observacao || '', descricao: l.descricao || '' } : null;
}

/** Confere se o usuário pode ver o lançamento (o vendedor dele está no escopo do usuário). */
async function conferirAcesso(usuario, l) {
	if (!l) throw regras.erro(404, 'Lançamento não encontrado.');
	await conferirVendedor(usuario, l.vendedor);
	return l;
}

/**
 * Detalhe do lançamento (as abas do desktop): produtos com a diferença para a tabela, dados do frete, o faturamento e as
 * notas referenciadas pelo frete. Os produtos e a observação do lançamento direto só com a 464.02, como o desktop.
 */
async function detalhe(id, usuario) {
	const bd = banco();
	const [l] = await b.consultar(`SELECT ${COLUNAS(bd)} ${FROM_LISTA(bd)} ${JOINS_DETALHE(bd)} WHERE lcc.ID = :id AND lcc.TIPO_DOCUMENTO <> '${t.SALDO_ANTERIOR}'`, { id: Number(id) || 0 });
	await conferirAcesso(usuario, l ? { vendedor: Number(l.vendedor) || 0 } : null);
	const linha = paraLinha(l);
	const verItens = !regras.ehDireto(linha) || usuario.pode.lancamento_direto;
	const [produtos, frete, faturamento, referenciados] = await Promise.all([
		verItens ? b.consultar(`SELECT i.PRODUTO_ID AS codigo, TRIM(p.NUM_ORIGINAL) AS identificacao, TRIM(p.DESCRICAO) AS descricao, i.QUANTIDADE AS quantidade,
			i.VALOR_TABELA AS valor_tabela, i.VALOR_FATURAMENTO AS valor_faturamento, i.VALOR_DESCONTO AS valor_desconto,
			IF(i.TABELA_PRECO_ID, CONCAT(i.TABELA_PRECO_ID, ' - ', COALESCE(TRIM(tp.DESCRICAO), '')), '') AS tabela_preco
			FROM ${bd.PRI}.item_lancamento_conta_corrente i
			LEFT JOIN ${bd.PUB}.cad_prod p ON p.CODIGO = i.PRODUTO_ID
			LEFT JOIN ${bd.PUB}.tab_precos tp ON tp.CODIGO = i.TABELA_PRECO_ID
			WHERE i.LANCAMENTO_CONTA_CORRENTE_ID = :id ORDER BY i.ID`, { id: linha.id }) : [],
		linha.tipo_documento === 'FRETE' && linha.faturamento_id ? b.consultar(`SELECT nf.VALOR_FRETE AS valor_frete, CONCAT(nf.TRANSACAO, ' - ', TRIM(tr.NOME)) AS transacao
			FROM ${bd.PRI}.cad_nf nf LEFT JOIN ${bd.PRI}.transacoes tr ON tr.CODIGO = nf.TRANSACAO WHERE nf.CODIGO = :nf`, { nf: linha.faturamento_id }) : [],
		linha.faturamento_id ? notas(bd, 'nf.CODIGO = :nf', { nf: linha.faturamento_id }) : [],
		linha.faturamento_id ? notas(bd, `nf.CODIGO IN (SELECT fr.REFERENCIADO FROM ${bd.PRI}.fatur_refer fr
			INNER JOIN ${bd.PRI}.cad_nf nff ON nff.CODIGO = fr.REFERENCIADOR INNER JOIN ${bd.PRI}.transacoes tf ON tf.CODIGO = nff.TRANSACAO
			WHERE fr.REFERENCIADOR = :nf AND tf.TIPO = 'H')`, { nf: linha.faturamento_id }) : [],
	]);
	return {
		lancamento: verItens ? linha : { ...linha, observacao: '' },
		produtos: produtos.map((p) => {
			const q = Number(p.quantidade) || 0;
			const diferenca = r2((Number(p.valor_faturamento) * q) - (Number(p.valor_tabela) * q) - (Number(p.valor_desconto) || 0));
			return { ...p, codigo: Number(p.codigo), quantidade: q, valor_tabela: r2(p.valor_tabela), valor_faturamento: r2(p.valor_faturamento),
				valor_desconto: r2(p.valor_desconto), total: r2(Number(p.valor_faturamento) * q), diferenca };
		}),
		ver_itens: verItens,
		frete: frete[0] ? { valor_frete: r2(frete[0].valor_frete), transacao: frete[0].transacao || '' } : null,
		faturamento: faturamento[0] || null,
		referenciados,
	};
}

/** Notas (faturamento e referenciadas) no formato das abas do desktop. */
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

module.exports = { usuarioDaTela, vendedor, vendedores, conferirVendedor, conferirAcesso, opcoes, filtros, listar, lancamento, detalhe, departamentoRestrito };
