const b = require('../baixa/banco');
const regras = require('./regras');

/*
 * Leituras da antecipação de cartões: listagem (CadAntecipaCartao.ExibirDados), uma antecipação com os recebíveis,
 * os recebíveis que podem entrar (AntecipaCartoes.ExibirDados) e as opções da tela. `acesso.contas` é a condição das
 * contas liberadas ao usuário sobre ct_mvto com o alias `ct` (contas_acesso.condicaoCompleta).
 */

const LIMITE_LISTA = 250;
const LIMITE_EXPORTACAO = 5000;
const LIMITE_RECEBIVEIS = regras.LIMITES.recebiveis;

const SITUACAO_FILTRO = { abertas: "ac.SITUACAO = 'A'", efetuadas: "ac.SITUACAO = 'B'", todas: '1 = 1' };
const PERIODOS = { antecipacao: 'ac.DATA_ANTECIPACAO', cadastro: 'ac.DATA_CADASTRO', efetivacao: 'ac.DATA_EFETIVACAO' };
const ORDENACOES = {
	codigo: 'ac.CODIGO', situacao: 'ac.SITUACAO', conta: 'ct.NOME', cartao: 'ca.NOME', cadastro: 'ac.DATA_CADASTRO', antecipacao: 'ac.DATA_ANTECIPACAO',
	efetivacao: 'ac.DATA_EFETIVACAO', bruto: 'ac.TOTAL_GERAL', juros: 'ac.TOTAL_JUROS', recebido: '(ac.TOTAL_GERAL - ac.TOTAL_JUROS)',
};

const data = (col) => `DATE_FORMAT(NULLIF(${col}, '0000-00-00'), '%Y-%m-%d')`;
const FROM = () => `FROM ${b.FIN()}.antec_cartao ac
	JOIN ${b.FIN()}.ct_mvto ct ON ct.CODIGO = ac.CONTA
	LEFT JOIN ${b.FIN()}.ct_cartao ca ON ca.CONTA = ac.CONTA AND ca.CARTAO = ac.CARTAO
	LEFT JOIN ${b.PRI()}.centro_custo cc ON cc.CODIGO = ac.LIG_ID_CENTROCUSTO`;
const COLUNAS = () => `ac.CODIGO AS codigo, ac.SITUACAO AS situacao, ac.CONTA AS conta, TRIM(ct.NOME) AS conta_nome, ct.FILIAL AS filial,
	ac.CARTAO AS cartao, TRIM(ca.NOME) AS cartao_nome, ca.TIPO_CAR AS cartao_tipo, IF(ca.TIPO_FIN = 'L', 'L', 'A') AS cartao_financiamento,
	${data('ac.DATA_CADASTRO')} AS cadastro, ${data('ac.DATA_ANTECIPACAO')} AS antecipacao, ${data('ac.DATA_EFETIVACAO')} AS efetivacao,
	${data('ac.DATA_FINAL')} AS data_final, ac.TOTAL_GERAL AS bruto, ac.TOTAL_JUROS AS total_juros, IFNULL(ac.VALOR_JUROS, 0) AS valor_juros,
	IFNULL(ac.VALOR_DESMEMBRAMENTO, 0) AS valor_desmembramento, CONVERT(ac.HISTORICO USING utf8) AS historico,
	IFNULL(ac.LIG_ID_CENTROCUSTO, 0) AS centro, TRIM(cc.NOME) AS centro_nome,
	(SELECT COUNT(*) FROM ${b.FIN()}.cartao_mvtos m WHERE m.COD_ANTECIPACAO = ac.CODIGO) AS quantidade`;

/** Linha da listagem/leitura no formato da API. */
function formatar(r) {
	const cartao = r.cartao_nome ? { cartao: Number(r.cartao), nome: r.cartao_nome, tipo: r.cartao_tipo, financiamento: r.cartao_financiamento } : null;
	return {
		codigo: Number(r.codigo), situacao: r.situacao, situacao_texto: regras.SITUACOES[r.situacao] || r.situacao,
		conta: Number(r.conta), conta_nome: r.conta_nome || '', filial: Number(r.filial) || 0,
		cartao: Number(r.cartao), cartao_nome: cartao ? regras.descricaoCartao(cartao) : `Cartão ${r.cartao}`,
		cadastro: r.cadastro || '', antecipacao: r.antecipacao || '', efetivacao: r.efetivacao || '', data_final: r.data_final || '',
		bruto: b.r2(r.bruto), total_juros: b.r2(r.total_juros), recebido: b.r2(Number(r.bruto) - Number(r.total_juros)),
		valor_juros: b.r2(r.valor_juros), valor_desmembramento: b.r2(r.valor_desmembramento),
		historico: r.historico || '', observacao: regras.observacaoDe(r.historico),
		centro: Number(r.centro) || 0, centro_nome: r.centro_nome || '', quantidade: Number(r.quantidade) || 0,
	};
}

function ordenacao(ordem) {
	let lista = [];
	try { lista = typeof ordem === 'string' ? JSON.parse(ordem) : (ordem || []); } catch (e) { lista = []; }
	const partes = (Array.isArray(lista) ? lista : []).filter((o) => o && ORDENACOES[o.campo])
		.map((o) => `${ORDENACOES[o.campo]} ${String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}`);
	return `ORDER BY ${partes.length ? `${partes.join(', ')}, ` : ''}ac.CODIGO DESC`;
}

/** WHERE da listagem a partir dos filtros (situação, busca, conta, cartão e período). */
function condicoes(f, acesso) {
	const where = [SITUACAO_FILTRO[f.situacao] || SITUACAO_FILTRO.abertas];
	const repl = {};
	const texto = String(f.texto || '').trim().slice(0, 100);
	if (texto) {
		where.push(`(ac.CODIGO = :codigo_texto OR CONVERT(ac.HISTORICO USING utf8) LIKE :texto OR ct.NOME LIKE :texto OR ca.NOME LIKE :texto OR cc.NOME LIKE :texto)`);
		repl.texto = `%${texto.replace(/\s+/g, '%')}%`;
		repl.codigo_texto = /^\d{1,10}$/.test(texto) ? Number(texto) : -1;
	}
	if (regras.codigo(f.conta)) { where.push('ac.CONTA = :conta'); repl.conta = regras.codigo(f.conta); }
	if (regras.codigo(f.cartao)) { where.push('ac.CARTAO = :cartao'); repl.cartao = regras.codigo(f.cartao); }
	const coluna = PERIODOS[f.periodo] || PERIODOS.antecipacao;
	const inicial = regras.dataIso(f.inicial);
	const final = regras.dataIso(f.final);
	if (inicial) { where.push(`${coluna} >= :inicial`); repl.inicial = inicial; }
	if (final) { where.push(`${coluna} <= :final`); repl.final = final; }
	return { sql: `WHERE ${where.join(' AND ')} ${acesso.contas || ''}`, repl };
}

/** Listagem paginada com os totais do filtro. limit = -1: todas (exportação, até LIMITE_EXPORTACAO). */
async function listar(f = {}, acesso = {}) {
	const { sql, repl } = condicoes(f, acesso);
	const todas = Number(f.limit) === -1;
	const limit = todas ? LIMITE_EXPORTACAO : Math.min(LIMITE_LISTA, Math.max(1, Number(f.limit) || 50));
	const offset = todas ? 0 : Math.max(0, Number(f.offset) || 0);
	const [[resumo], linhas] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS quantidade, IFNULL(SUM(ac.TOTAL_GERAL), 0) AS bruto, IFNULL(SUM(ac.TOTAL_JUROS), 0) AS juros ${FROM()} ${sql}`, repl),
		b.consultar(`SELECT ${COLUNAS()} ${FROM()} ${sql} ${ordenacao(f.ordem)} LIMIT ${limit} OFFSET ${offset}`, repl),
	]);
	const bruto = b.r2(resumo.bruto);
	const juros = b.r2(resumo.juros);
	return {
		total: Number(resumo.quantidade) || 0,
		resumo: { quantidade: Number(resumo.quantidade) || 0, bruto, juros, recebido: b.r2(bruto - juros) },
		data: linhas.map(formatar),
	};
}

/** Recebíveis de cartão no formato da tela. */
function formatarRecebivel(r, antecipacao) {
	const bruto = b.r2(r.bruto);
	const taxa = b.r2(r.taxa);
	return {
		codigo: Number(r.codigo), parcela: Number(r.parcela) || 0, bruto, taxa, valor_taxa: b.r2((bruto * taxa) / 100),
		liquido: Math.round(regras.liquidoDe({ bruto, taxa }) * 1000) / 1000,
		lancamento: r.lancamento || '', credito: r.credito || '', nsu: r.nsu || '', autorizacao: r.autorizacao || '',
		documentos: r.documentos || '', clientes: r.clientes || '',
		conciliado: r.baixado === 'S',
		marcado: Number(antecipacao) > 0 && Number(r.antecipacao) === Number(antecipacao),
	};
}

const COLUNAS_RECEBIVEL = () => `cm.CODIGO AS codigo, cm.PARCELA AS parcela, cm.VALOR_BRUTO AS bruto, cm.JUROS AS taxa, cm.COD_ANTECIPACAO AS antecipacao, cm.BAIXADO AS baixado,
	${data('cm.DATA_LANCAMENTO')} AS lancamento, ${data('cm.DATA_CREDITO')} AS credito, TRIM(cm.DOC_CARTAO) AS nsu, TRIM(cm.AUTORIZACAO_CARTAO) AS autorizacao,
	(SELECT GROUP_CONCAT(DISTINCT TRIM(cr.DOCUMENTO) SEPARATOR ', ') FROM ${b.FIN()}.contas_cartoes x JOIN ${b.FIN()}.ct_receb cr ON cr.CODIGO = x.CT_RECEB
		WHERE x.CARTAO = cm.CODIGO) AS documentos,
	(SELECT GROUP_CONCAT(DISTINCT TRIM(cl.NOME) SEPARATOR ', ') FROM ${b.FIN()}.contas_cartoes x JOIN ${b.FIN()}.ct_receb cr ON cr.CODIGO = x.CT_RECEB
		JOIN ${b.PUB()}.cad_clie cl ON cl.CODIGO = cr.CLIENTE WHERE x.CARTAO = cm.CODIGO) AS clientes`;

/**
 * Recebíveis que podem entrar na antecipação: da conta e do cartão, não conciliados e sem antecipação (ou já desta,
 * ao alterar). Filtros opcionais da tela do desktop: lançamento e crédito de/até e faixa de valor bruto.
 * (O desktop, ao alterar, trazia também recebíveis livres de outras contas por um OR sem parênteses.)
 */
async function recebiveis(f = {}, t = null) {
	const where = ["cm.CONTA = :conta AND cm.CARTAO = :cartao AND cm.BAIXADO <> 'S' AND (cm.COD_ANTECIPACAO = 0 OR cm.COD_ANTECIPACAO = :antecipacao)"];
	const repl = { conta: regras.codigo(f.conta), cartao: regras.codigo(f.cartao), antecipacao: regras.codigo(f.antecipacao) || -1 };
	for (const [campo, coluna] of [['lancamento', 'cm.DATA_LANCAMENTO'], ['credito', 'cm.DATA_CREDITO']]) {
		const de = regras.dataIso(f[`${campo}_inicial`]);
		const ate = regras.dataIso(f[`${campo}_final`]);
		if (de) { where.push(`${coluna} >= :${campo}_de`); repl[`${campo}_de`] = de; }
		if (ate) { where.push(`${coluna} <= :${campo}_ate`); repl[`${campo}_ate`] = ate; }
	}
	const vMin = regras.valorEmReais(f.valor_inicial);
	const vMax = regras.valorEmReais(f.valor_final);
	if (vMin > 0) { where.push('cm.VALOR_BRUTO >= :vmin'); repl.vmin = vMin; }
	if (vMax > 0) { where.push('cm.VALOR_BRUTO <= :vmax'); repl.vmax = vMax; }
	const linhas = await b.consultar(`SELECT ${COLUNAS_RECEBIVEL()} FROM ${b.FIN()}.cartao_mvtos cm WHERE ${where.join(' AND ')}
		ORDER BY cm.DATA_LANCAMENTO, cm.CODIGO LIMIT ${LIMITE_RECEBIVEIS + 1}`, repl, t);
	return {
		limite: LIMITE_RECEBIVEIS, mais: linhas.length > LIMITE_RECEBIVEIS,
		data: linhas.slice(0, LIMITE_RECEBIVEIS).map((r) => formatarRecebivel(r, f.antecipacao)),
	};
}

/** Uma antecipação (null quando não existe ou a conta não está liberada), com os recebíveis e os nomes dos cadastros. */
async function ler(codigo, acesso = {}, { t = null, travar = false } = {}) {
	const [r] = await b.consultar(`SELECT ${COLUNAS()}, ac.PLANO_DINHEIRO AS plano_dinheiro, ac.PLANO_TARIFA AS plano_tarifa, ac.EMPRESA AS empresa,
			ac.FORNEC_PAG AS fornecedor, ac.TIPO_PAG AS tipo_pagamento, IFNULL(ac.DESMEMBRAR_JUROS, 'N') AS desmembrar,
			IFNULL(ac.EMPRESA_DESMEMBRAMENTO, 0) AS d_empresa, IFNULL(ac.FORNECEDOR_DESMEMBRAMENTO, 0) AS d_fornecedor,
			IFNULL(ac.TIPO_PAGAMENTO_DESMEMBRAMENTO, 0) AS d_tipo, IFNULL(ac.PLANO_TARIFA_DESMEMBRAMENTO, 0) AS d_plano,
			ac.MVTO_DIN AS mvto_din, ac.MVTO_TAR AS mvto_tar, IFNULL(ac.MVTO_DESMEMBRAMENTO, 0) AS mvto_desmembramento
		${FROM()} WHERE ac.CODIGO = :codigo ${acesso.contas || ''} ${travar ? 'FOR UPDATE' : ''}`, { codigo: regras.codigo(codigo) }, t);
	if (!r) return null;
	const a = {
		...formatar(r),
		plano_dinheiro: Number(r.plano_dinheiro) || 0, plano_tarifa: Number(r.plano_tarifa) || 0, empresa: Number(r.empresa) || 0,
		fornecedor: Number(r.fornecedor) || 0, tipo_pagamento: Number(r.tipo_pagamento) || 0, desmembrar: r.desmembrar === 'S',
		desmembramento: { empresa: Number(r.d_empresa) || 0, fornecedor: Number(r.d_fornecedor) || 0, tipo_pagamento: Number(r.d_tipo) || 0, plano: Number(r.d_plano) || 0 },
		mvto_din: Number(r.mvto_din) || 0, mvto_tar: Number(r.mvto_tar) || 0, mvto_desmembramento: Number(r.mvto_desmembramento) || 0,
	};
	const linhas = await b.consultar(`SELECT ${COLUNAS_RECEBIVEL()} FROM ${b.FIN()}.cartao_mvtos cm WHERE cm.COD_ANTECIPACAO = :codigo
		ORDER BY cm.DATA_LANCAMENTO, cm.CODIGO`, { codigo: a.codigo }, t);
	a.recebiveis = linhas.map((x) => formatarRecebivel(x, a.codigo));
	a.nomes = await nomes(a, t);
	return a;
}

/** Nomes dos cadastros da antecipação (para a tela e a prévia). */
async function nomes(a, t) {
	const planos = [a.plano_dinheiro, a.plano_tarifa, a.desmembramento.plano].filter(Boolean);
	const fornecedores = [a.fornecedor, a.desmembramento.fornecedor].filter(Boolean);
	const tipos = [a.tipo_pagamento, a.desmembramento.tipo_pagamento].filter(Boolean);
	const empresas = [a.empresa, a.desmembramento.empresa].filter(Boolean);
	const mapa = async (sql, lista) => (lista.length ? new Map((await b.consultar(sql, { lista }, t)).map((x) => [Number(x.c), x.n || ''])) : new Map());
	const [p, f, tp, e] = await Promise.all([
		mapa(`SELECT CODIGO AS c, TRIM(NOME) AS n FROM ${b.PRI()}.plano_financeiro WHERE CODIGO IN (:lista)`, planos),
		mapa(`SELECT CODIGO AS c, COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) AS n FROM ${b.PUB()}.cad_forn WHERE CODIGO IN (:lista)`, fornecedores),
		mapa(`SELECT CODIGO AS c, TRIM(NOME) AS n FROM ${b.FIN()}.tip_rece WHERE CODIGO IN (:lista)`, tipos),
		mapa(`SELECT FILIAL AS c, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) AS n FROM ${b.PRI()}.empresas WHERE FILIAL IN (:lista)`, empresas),
	]);
	return {
		plano_dinheiro: p.get(a.plano_dinheiro) || '', plano_tarifa: p.get(a.plano_tarifa) || '', fornecedor: f.get(a.fornecedor) || '',
		tipo_pagamento: tp.get(a.tipo_pagamento) || '', empresa: e.get(a.empresa) || '',
		desmembramento: { plano: p.get(a.desmembramento.plano) || '', fornecedor: f.get(a.desmembramento.fornecedor) || '',
			tipo_pagamento: tp.get(a.desmembramento.tipo_pagamento) || '', empresa: e.get(a.desmembramento.empresa) || '' },
	};
}

/** Cartões ativos das contas liberadas que não são caixa (LocalizaConta do desktop), agrupados por conta. */
async function contasComCartao(acesso = {}, t = null) {
	const linhas = await b.consultar(`SELECT ca.CONTA AS conta, TRIM(ct.NOME) AS conta_nome, ct.FILIAL AS filial, ca.CARTAO AS cartao, TRIM(ca.NOME) AS nome,
			ca.TIPO_CAR AS tipo, IF(ca.TIPO_FIN = 'L', 'L', 'A') AS financiamento, ca.JUROS AS taxa
		FROM ${b.FIN()}.ct_cartao ca JOIN ${b.FIN()}.ct_mvto ct ON ct.CODIGO = ca.CONTA
		WHERE IFNULL(ca.ATIVO, 'S') = 'S' AND ct.TIPO_CONTA <> 'C' ${acesso.contas || ''}
		ORDER BY ct.NOME, ca.CONTA, ca.CARTAO`, {}, t);
	const contas = new Map();
	for (const c of linhas) {
		const conta = Number(c.conta);
		if (!contas.has(conta)) contas.set(conta, { codigo: conta, nome: c.conta_nome || '', filial: Number(c.filial) || 0, cartoes: [] });
		contas.get(conta).cartoes.push({ cartao: Number(c.cartao), nome: regras.descricaoCartao(c), taxa: b.r2(c.taxa) });
	}
	return [...contas.values()];
}

/** Um cartão ativo da conta (null quando não existe ou está inativo). */
async function cartaoDaConta(conta, cartao, t = null) {
	const [c] = await b.consultar(`SELECT CARTAO AS cartao, TRIM(NOME) AS nome, TIPO_CAR AS tipo, IF(TIPO_FIN = 'L', 'L', 'A') AS financiamento
		FROM ${b.FIN()}.ct_cartao WHERE CONTA = :conta AND CARTAO = :cartao AND IFNULL(ATIVO, 'S') = 'S' LIMIT 1`, { conta, cartao }, t);
	return c ? { ...c, cartao: Number(c.cartao), descricao: regras.descricaoCartao(c) } : null;
}

/** Opções da tela: contas com cartão, empresas liberadas e a data de hoje. */
async function opcoes(acesso = {}) {
	const [contas, empresas] = await Promise.all([
		contasComCartao(acesso),
		b.consultar(`SELECT E.FILIAL AS filial, COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), NULLIF(TRIM(E.NOME_REDUZ), ''), TRIM(E.RAZAO_SOCIAL)) AS nome
			FROM ${b.PRI()}.empresas E WHERE 1 = 1 ${acesso.empresas || ''} ORDER BY E.FILIAL`),
	]);
	return {
		contas, empresas: empresas.map((e) => ({ filial: Number(e.filial), nome: e.nome || `Empresa ${e.filial}` })),
		hoje: b.agora().data, limites: regras.LIMITES, situacoes: regras.SITUACOES,
	};
}

module.exports = { LIMITE_LISTA, LIMITE_EXPORTACAO, ORDENACOES, condicoes, listar, ler, recebiveis, contasComCartao, cartaoDaConta, opcoes, _interno: { formatar, ordenacao } };
