const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const ranque = require('../ranqueamento_vendas/consulta');
const regrasRanque = require('../ranqueamento_vendas/regras');
const parametrosCliente = require('../../../utils/parametros_cliente');
const r = require('./dashboard_regras');
const rc = require('./contatos_efetuados_regras');
const t = require('./tabelas');
const acoes = require('./dashboard_acoes');

/*
 * Dashboard da Gestão de Vendas (TFRM_DashboardGestaoVendas do desktop), só leitura. Regras puras em
 * dashboard_regras.js.
 *
 *   opcoes   empresas liberadas, frotas ativas, vendedores que o usuário pode escolher, parâmetros e o mês
 *   resumo   quadro do mês, vendas (meta, médias, estimado), faturamento do vendedor, vendas e pedidos por dia,
 *            gráfico meta × realizado, limite de crédito e a contagem da carteira
 *   carteira clientes do vendedor por classe (ativos, inativos, nunca compraram), com busca, frota e filtro avançado
 *   cliente  contatos, contatos efetuados, frotas e catálogos recebidos (prévia)
 *   (as ações da etapa 2 — contato, retorno, telefone/e-mail, troca automática — ficam em dashboard_acoes.js)
 *
 * ctx: { usuario: { codigo, departamento }, pode: { vendedores (478.01), outros_departamentos (017.83), valores
 * (394.04) }, filiais(coluna) → condição das empresas liberadas, empresaLiberada(codigo), avancado(definicao) → SQL }.
 *
 * Vendas como o desktop: notas não canceladas de transação de saída, itens de faturamento (MP.TIPO = 'F'), pela data
 * de saída; devoluções (transação tipo D) descontadas com "Descontar devoluções" e só as transações dos Parâmetros de
 * Ranque de Vendas quando houver; valores divididos pelo divisor e truncados nas casas decimais desses parâmetros.
 */

const numero = (v) => Number(v) || 0;
const CACHE_MS = 60 * 1000;
const JANELA = require('./dashboard_acoes_regras').JANELA_ALTERACAO;
const cacheCarteira = new Map();

/** Prazo (dias) do cliente ativo e dias para pedir a atualização do cadastro (Parâmetros do sistema). */
async function prazos() {
	const s = await parametrosCliente.sistema().catch(() => ({}));
	return { ativo: numero(s.PRAZO_DIAS_COMPRA_CLIENTE_ATIVO), atualizar: numero(s.DIAS_ATUALIZA_CAD_CLIE) };
}

/** Vendedor (cad_vend) que o usuário pode ver: sem 017.83, só do próprio departamento (como o desktop). */
async function lerVendedor(codigo, ctx) {
	const [v] = await b.consultar(`SELECT v.CODIGO AS codigo, TRIM(v.NOME) AS nome, TRIM(v.APELIDO) AS apelido, IFNULL(v.DEPARTAMENTO_ID, 0) AS departamento,
		IFNULL(v.SALDO_CONTA_CORRENTE, 0) AS saldo, IFNULL(v.LIMITE_CONTA_CORRENTE_NEGATIVO, 0) AS limite
		FROM ${b.PUB()}.cad_vend v WHERE v.CODIGO = :c`, { c: numero(codigo) });
	if (!v) return null;
	if (!ctx.pode.outros_departamentos && numero(v.departamento) !== numero(ctx.usuario.departamento) && numero(v.codigo) !== numero(ctx.usuario.codigo)) return null;
	return { ...v, codigo: numero(v.codigo), departamento: numero(v.departamento), saldo: numero(v.saldo), limite: numero(v.limite) };
}

/**
 * Vendedor dos filtros: sem 478.01 sempre o próprio usuário; com ela, o escolhido (ou o usuário), desde que do mesmo
 * departamento quando falta a 017.83. 404 quando não existe ou não pode ser visto.
 */
async function vendedorDosFiltros(q, ctx) {
	const pedido = ctx.pode.vendedores ? numero(q.vendedor) || ctx.usuario.codigo : ctx.usuario.codigo;
	const v = await lerVendedor(pedido, ctx);
	if (!v) throw new ErroBaixa(404, 'Vendedor não localizado ou você não tem permissão de acesso a esse cadastro.');
	return v;
}

async function empresaDosFiltros(q, ctx) {
	const empresa = numero(q.empresa);
	if (empresa && !(await ctx.empresaLiberada(empresa))) throw new ErroBaixa(403, 'A empresa escolhida não está liberada para você.');
	return empresa;
}

/** Opções da tela. */
async function opcoes(ctx) {
	const deptos = ctx.pode.outros_departamentos ? '' : 'AND (IFNULL(v.DEPARTAMENTO_ID, 0) = :d OR v.CODIGO = :u)';
	const [empresas, frotas, vendedores, parametros, p] = await Promise.all([
		b.consultar(`SELECT e.FILIAL AS codigo, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.NOME_FANTASIA)) AS nome FROM ${b.PRI()}.empresas e WHERE 1 = 1 ${ctx.filiais('e.FILIAL')} ORDER BY e.FILIAL`),
		b.consultar(`SELECT ID_FROTA AS codigo, TRIM(DESCRICAO) AS nome FROM ${b.PRI()}.frotas WHERE ATIVO = 'S' ORDER BY DESCRICAO`).catch(() => []),
		ctx.pode.vendedores
			? b.consultar(`SELECT v.CODIGO AS codigo, TRIM(v.NOME) AS nome, TRIM(v.APELIDO) AS apelido FROM ${b.PUB()}.cad_vend v
				WHERE v.CODIGO <> 0 AND (v.ATIVO = 'S' OR v.CODIGO = :u) ${deptos} ORDER BY v.NOME`, { d: ctx.usuario.departamento, u: ctx.usuario.codigo })
			: [],
		ranque.lerParametros(),
		prazos(),
	]);
	const usuario = await lerVendedor(ctx.usuario.codigo, { ...ctx, pode: { ...ctx.pode, outros_departamentos: true } });
	return {
		empresas: empresas.map((e) => ({ codigo: numero(e.codigo), texto: `${String(e.codigo).padStart(3, '0')} / ${e.nome || ''}` })),
		frotas: frotas.map((f) => ({ codigo: numero(f.codigo), nome: f.nome || '' })),
		vendedores: vendedores.map((v) => ({ codigo: numero(v.codigo), nome: v.nome || '', apelido: v.apelido || '' })),
		usuario: { codigo: ctx.usuario.codigo, nome: usuario ? usuario.nome : '' },
		parametros: { ...parametros, prazo_ativo: p.ativo, dias_atualizar: p.atualizar },
		classes: r.CLASSES, mes: r.mes(''), pode: ctx.pode,
	};
}

// ---------------------------------------------------------------- vendas e pedidos do mês

const TRANSACAO_DO_RANQUE = () => `EXISTS (SELECT 1 FROM ${b.PRI()}.parametros_ranquevendas_transacao mt WHERE mt.LIG_ID_TRANSACAO = CN.TRANSACAO AND mt.FILIAL_TRANSACAO = CN.FILIAL)`;

/** Vendas e devoluções do vendedor no mês, por dia e empresa (bruto, descontos, notas). */
async function vendasDoMes(f, ctx, p) {
	const cond = ["CN.CANCELADA <> 'S'", 'CN.DATA_SAIDA_ENTRADA BETWEEN :de AND :ate', 'CN.VEND1 = :vendedor'];
	const params = { de: f.de, ate: f.ate, vendedor: f.vendedor };
	if (f.empresa) { cond.push('CN.FILIAL = :empresa'); params.empresa = f.empresa; }
	const filiais = ctx.filiais('CN.FILIAL');
	const de = `FROM ${b.PRI()}.cad_nf CN FORCE INDEX (DATA_SAIDA_ENTRADA)
		JOIN ${b.PRI()}.transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL
		JOIN ${b.PRI()}.mvto_produtos MP ON MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F'`;
	const chave = "DATE_FORMAT(CN.DATA_SAIDA_ENTRADA, '%Y-%m-%d') AS data, CN.FILIAL AS empresa";
	const [vendas, devolucoes] = await Promise.all([
		b.consultar(`SELECT ${chave}, SUM(MP.TOTAL) AS bruto, SUM(MP.VALOR_DESCONTO) AS desconto, COUNT(DISTINCT CN.CODIGO) AS notas
			${de} WHERE ${cond.join(' AND ')} AND T.ENT_SAI = 'S'${p.com_transacoes ? ` AND ${TRANSACAO_DO_RANQUE()}` : ''}${filiais} GROUP BY 1, 2`, params),
		p.descontar_devolucoes
			? b.consultar(`SELECT ${chave}, SUM(MP.TOTAL) AS devolucao ${de} WHERE ${cond.join(' AND ')} AND T.TIPO = 'D'${filiais} GROUP BY 1, 2`, params)
			: [],
	]);
	return { vendas, devolucoes };
}

/** Pedidos do vendedor por dia (situações AP, AI, FI e FP, sem brinde), como "Pedidos por Dia" do desktop. */
async function pedidosDoMes(f, ctx, p) {
	const cond = ['o.VENDEDOR = :vendedor', 'o.DATA_PEDIDO BETWEEN :de AND :ate', 'o.TIPO_PEDIDO <> 1', "o.SITUACAO IN ('AP', 'AI', 'FI', 'FP')"];
	const params = { de: f.de, ate: f.ate, vendedor: f.vendedor };
	if (f.empresa) { cond.push('o.FILIAL = :empresa'); params.empresa = f.empresa; }
	const linhas = await b.consultar(`SELECT DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d') AS data, o.FILIAL AS empresa,
		SUM(o.TOTAL_PRODUTOS + o.TOTAL_SERVICOS) AS total, COUNT(*) AS quantidade
		FROM ${b.PRI()}.cad_orca o WHERE ${cond.join(' AND ')}${ctx.filiais('o.FILIAL')} GROUP BY 1, 2 ORDER BY 1, 2`, params);
	return linhas.map((l) => ({ data: l.data, empresa: numero(l.empresa), total: rc.truncar(numero(l.total) / p.divisor, p.casas_decimais), quantidade: numero(l.quantidade) }));
}

/** Meta do vendedor no mês: metas ativas dentro do mês, da empresa escolhida e as de todas as empresas. */
async function metaDoMes(f) {
	const [m] = await b.consultar(`SELECT IFNULL(SUM(mv.VALOR_META), 0) AS valor, COUNT(*) AS metas
		FROM ${b.PRI()}.metas_vendedor mv JOIN ${b.PRI()}.metas m ON m.ID_META = mv.LIG_ID_META
		WHERE m.ATIVO = 'S' AND m.DATA_INICIAL >= :de AND m.DATA_FINAL <= :ate AND mv.LIG_ID_VENDEDOR = :vendedor
		AND ${f.empresa ? 'm.LIG_ID_FILIAL IN (0, :empresa)' : '1 = 1'}`, { de: f.de, ate: f.ate, vendedor: f.vendedor, empresa: f.empresa });
	return { valor: numero(m && m.valor), metas: numero(m && m.metas) };
}

// ---------------------------------------------------------------- carteira

/**
 * Classe de cada cliente da carteira do vendedor (todos os clientes ativos no cadastro com ele como vendedor) e os que
 * devem atualizar o cadastro (títulos vencidos em aberto e recadastro há mais dias que o parâmetro). Guardada por um
 * minuto: a paginação e as contagens não refazem a classificação.
 */
async function classificacao(vendedor, prazo, diasAtualizar, ctx) {
	const chave = `${b.PUB()}|${vendedor}|${prazo}|${diasAtualizar}|${ctx.filiais('r.FILIAL')}`;
	const guardado = cacheCarteira.get(chave);
	if (guardado && Date.now() - guardado.em < CACHE_MS) return guardado.dados;
	const [linhas, atualizar] = await Promise.all([
		b.consultar(`SELECT c.CODIGO AS codigo, c.REDE_GRUPO AS rede, DATE_FORMAT(c.ULTIMA_COMPRA, '%Y-%m-%d') AS ultima,
			DATEDIFF(CURDATE(), c.ULTIMA_COMPRA) AS dias FROM ${b.PUB()}.cad_clie c WHERE c.ATIVO = 'S' AND c.VENDEDOR = :v`, { v: vendedor }),
		diasAtualizar > 0
			? b.consultar(`SELECT r.CLIENTE AS codigo FROM ${b.PUB()}.cad_clie c STRAIGHT_JOIN ${b.FIN()}.ct_receb r ON r.CLIENTE = c.CODIGO
				WHERE c.ATIVO = 'S' AND c.VENDEDOR = :v AND DATEDIFF(CURDATE(), c.DATA_RECAD) > :d AND r.VALOR_PAGO = 0 AND r.VENCIMENTO <= CURDATE()${ctx.filiais('r.FILIAL')}
				GROUP BY r.CLIENTE`, { v: vendedor, d: diasAtualizar })
			: [],
	]);
	const dados = { classes: r.classificar(linhas, prazo), atualizar: new Set(atualizar.map((a) => numero(a.codigo))) };
	cacheCarteira.set(chave, { em: Date.now(), dados });
	if (cacheCarteira.size > 200) cacheCarteira.delete(cacheCarteira.keys().next().value);
	return dados;
}

/** Condições da busca, da frota e do filtro avançado sobre cad_clie (sem apelido, como o catálogo de clientes). */
function condicoesCarteira(q, ctx) {
	const cond = [];
	const params = {};
	const palavras = r.palavras(q.texto);
	if (palavras.length) {
		const porPalavra = palavras.map((p, i) => {
			params[`p${i}`] = `%${p}%`;
			return `(cad_clie.NOME LIKE :p${i} OR cad_clie.APELIDO LIKE :p${i} OR cad_clie.CIDADE LIKE :p${i} OR cad_clie.DESCRICAO_ADICIONAL LIKE :p${i})`;
		}).join(' AND ');
		params.inteiro = `%${palavras.join(' ')}%`;
		params.codigo = /^\d{1,9}$/.test(palavras.join('')) ? Number(palavras.join('')) : -1;
		cond.push(`((${porPalavra}) OR cad_clie.CPF LIKE :inteiro OR cad_clie.CODIGO = :codigo
			OR EXISTS (SELECT 1 FROM ${b.PUB()}.cli_cont ct WHERE ct.CLIENTE = cad_clie.CODIGO AND (ct.NOME LIKE :inteiro OR ct.EMAIL LIKE :inteiro)))`);
	}
	if (numero(q.frota)) {
		cond.push(`EXISTS (SELECT 1 FROM ${b.PRI()}.frotas_clientes fc WHERE fc.LIG_ID_CLIENTE = cad_clie.CODIGO AND fc.LIG_ID_FROTA = :frota)`);
		params.frota = numero(q.frota);
	}
	if (q.avancado) {
		const sql = ctx.avancado(q.avancado);
		if (sql) cond.push(`(${sql})`);
	}
	return { cond, params };
}

const DATA = (col) => `IF(${col} > '1900-01-01', DATE_FORMAT(${col}, '%Y-%m-%d'), NULL)`;
const COLUNAS_ORDEM = {
	cliente: 'cad_clie.NOME', cidade: 'cad_clie.CIDADE', ultimo_contato: 'cad_clie.DATA_ULT_CONTATO', retorno: 'cad_clie.DATA_HORA_RETORNO',
	ultima_compra: 'cad_clie.ULTIMA_COMPRA', dias_vendedor: 'dias_vendedor', recadastro: 'cad_clie.DATA_RECAD',
};

/** Totais comprados, notas e títulos vencidos de uma lista de clientes (por partes, para a exportação). */
async function movimento(codigos, ctx) {
	const total = new Map();
	const pendentes = new Map();
	for (let i = 0; i < codigos.length; i += 500) {
		const parte = codigos.slice(i, i + 500);
		const [nf, tit] = await Promise.all([
			b.consultar(`SELECT N.CODIGO_CLI_FOR AS codigo, SUM(N.TOTAL_NF) AS total, COUNT(*) AS notas FROM ${b.PRI()}.cad_nf N
				JOIN ${b.PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
				WHERE N.CODIGO_CLI_FOR IN (:c) AND N.CLI_FOR = 'C' AND N.CANCELADA = 'N' AND T.ENT_SAI = 'S' AND N.DATA_EMISSAO > '1900-01-01'${ctx.filiais('N.FILIAL')}
				GROUP BY N.CODIGO_CLI_FOR`, { c: parte }),
			b.consultar(`SELECT r.CLIENTE AS codigo, COUNT(*) AS qtd FROM ${b.FIN()}.ct_receb r
				WHERE r.CLIENTE IN (:c) AND r.VALOR_PAGO = 0 AND r.VENCIMENTO <= CURDATE()${ctx.filiais('r.FILIAL')} GROUP BY r.CLIENTE`, { c: parte }),
		]);
		for (const x of nf) total.set(numero(x.codigo), { total: numero(x.total), notas: numero(x.notas) });
		for (const x of tit) pendentes.set(numero(x.codigo), numero(x.qtd));
	}
	return { total, pendentes };
}

/**
 * Carteira: q = { vendedor, classe (A|I|N), texto, frota, avancado, ordem, offset, limit (-1 = todos), somente_total }.
 * Devolve as linhas da classe, o total filtrado e a contagem das três classes com os mesmos filtros.
 */
async function carteira(q, ctx) {
	const v = await vendedorDosFiltros(q, ctx);
	const classe = r.CLASSES[q.classe] ? q.classe : 'A';
	const prazo = await prazos();
	const { classes, atualizar } = await classificacao(v.codigo, prazo.ativo, prazo.atualizar, ctx);
	const { cond, params } = condicoesCarteira(q, ctx);
	const base = `FROM ${b.PUB()}.cad_clie cad_clie WHERE cad_clie.ATIVO = 'S' AND cad_clie.VENDEDOR = :vendedor${cond.length ? ` AND ${cond.join(' AND ')}` : ''}`;
	const repl = { ...params, vendedor: v.codigo };
	let filtrados = cond.length ? (await b.consultar(`SELECT cad_clie.CODIGO AS codigo ${base}`, repl)).map((x) => numero(x.codigo)) : [...classes.keys()];
	// Troca automática de vendedor: dias que faltam (só os que trocam em até 15 dias) e o filtro "Perde a carteira"
	const prev = await acoes.previsoes(v.codigo).catch(() => ({ mapa: new Map() }));
	const perdeEm = (codigo) => { const x = prev.mapa.get(codigo); return x !== undefined && x <= JANELA ? x : null; };
	const perdem = filtrados.filter((c) => perdeEm(c) !== null && classes.has(c)).length;
	if (q.perde === '1') filtrados = filtrados.filter((c) => perdeEm(c) !== null);
	const contagem = { A: 0, I: 0, N: 0 };
	const daClasse = [];
	for (const c of filtrados) {
		const k = classes.get(c);
		if (!k) continue;
		contagem[k] += 1;
		if (k === classe) daClasse.push(c);
	}
	const resposta = { vendedor: { codigo: v.codigo, nome: v.nome }, classe, total: daClasse.length, contagem, atualizar: atualizar.size, perdem, alteracao_automatica: Boolean(prev.ativa), prazo_ativo: prazo.ativo, dias_atualizar: prazo.atualizar };
	if (q.somente_total || !daClasse.length) return { ...resposta, data: [] };

	const o = r.ordem(q.ordem);
	const limite = Number(q.limit) === -1 ? t.LIMITES.exportacao : Math.min(Math.max(numero(q.limit) || 25, 1), 200);
	const offset = Number(q.limit) === -1 ? 0 : Math.max(numero(q.offset), 0);
	const linhas = await b.consultar(`SELECT cad_clie.CODIGO AS codigo, TRIM(cad_clie.NOME) AS nome, TRIM(cad_clie.APELIDO) AS apelido, TRIM(cad_clie.CIDADE) AS cidade,
		TRIM(cad_clie.ESTADO) AS estado, TRIM(cad_clie.TELEFONE_COM) AS telefone, TRIM(cad_clie.TELEFONE_RES) AS telefone_res, TRIM(cad_clie.CELULAR) AS celular,
		TRIM(cad_clie.EMAIL) AS email, cad_clie.BLOQUEADO AS bloqueado, cad_clie.CPF AS documento,
		${DATA('cad_clie.DATA_ULT_CONTATO')} AS ultimo_contato, IF(cad_clie.DATA_ULT_CONTATO > '1900-01-01', DATEDIFF(CURDATE(), cad_clie.DATA_ULT_CONTATO), NULL) AS dias_sem_contato,
		IF(cad_clie.DATA_HORA_RETORNO > '1900-01-01', DATE_FORMAT(cad_clie.DATA_HORA_RETORNO, '%Y-%m-%d %H:%i'), NULL) AS retorno,
		${DATA('cad_clie.ULTIMA_COMPRA')} AS ultima_compra, IF(cad_clie.ULTIMA_COMPRA > '1900-01-01', DATEDIFF(CURDATE(), cad_clie.ULTIMA_COMPRA), NULL) AS dias_compra,
		DATEDIFF(CURDATE(), COALESCE(cad_clie.DATA_ATRIBUICAO_VENDEDOR, CURDATE())) AS dias_vendedor,
		${DATA('cad_clie.DATA_RECAD')} AS recadastro, IF(cad_clie.DATA_RECAD > '1900-01-01', DATEDIFF(CURDATE(), cad_clie.DATA_RECAD), NULL) AS dias_recadastro,
		cad_clie.REDE_GRUPO AS rede, TRIM(rg.NOME) AS rede_nome,
		(SELECT CONCAT_WS('|', TRIM(ct.NOME), TRIM(ct.TELEFONE), TRIM(ct.CELULAR), TRIM(ct.EMAIL)) FROM ${b.PUB()}.cli_cont ct
			WHERE ct.CLIENTE = cad_clie.CODIGO AND ct.COMPRADOR = 'S' ORDER BY ct.SEQUENCIA LIMIT 1) AS contato
		FROM ${b.PUB()}.cad_clie cad_clie LEFT JOIN ${b.PUB()}.redes_grupos rg ON rg.CODIGO = cad_clie.REDE_GRUPO AND cad_clie.REDE_GRUPO <> 0
		WHERE cad_clie.CODIGO IN (:codigos)
		ORDER BY ${COLUNAS_ORDEM[o.campo]} ${o.direcao}, cad_clie.NOME LIMIT :limite OFFSET :offset`, { codigos: daClasse, limite, offset });
	const mov = await movimento(linhas.map((l) => numero(l.codigo)), ctx);
	const data = linhas.map((l) => {
		const codigo = numero(l.codigo);
		const [nome, telefone, celular, email] = String(l.contato || '').split('|');
		const m = mov.total.get(codigo) || { total: 0, notas: 0 };
		return {
			...l, codigo, rede: numero(l.rede), dias_sem_contato: l.dias_sem_contato === null ? null : numero(l.dias_sem_contato), dias_compra: l.dias_compra === null ? null : numero(l.dias_compra),
			dias_vendedor: numero(l.dias_vendedor), dias_recadastro: l.dias_recadastro === null ? null : numero(l.dias_recadastro), contato: l.contato ? { nome, telefone, celular, email } : null,
			total_comprado: ctx.pode.valores ? r.r2(m.total) : null, notas: m.notas, pendentes: mov.pendentes.get(codigo) || 0,
			atualizar: atualizar.has(codigo), classe, perde_em: perdeEm(codigo),
		};
	});
	return { ...resposta, data, valores_bloqueados: !ctx.pode.valores };
}

// ---------------------------------------------------------------- resumo

/** Resumo do mês do vendedor (cabeçalho e abas Pedidos e Vendas, Gráfico e Limite de Crédito). */
async function resumo(q, ctx, hoje = new Date()) {
	const v = await vendedorDosFiltros(q, ctx);
	const empresa = await empresaDosFiltros(q, ctx);
	const m = r.mes(q.mes, hoje);
	const f = { ...m, vendedor: v.codigo, empresa };
	const p = await ranque.lerParametros();
	const prazo = await prazos();
	const [{ vendas, devolucoes }, pedidos, meta, carteiraTotal, cl] = await Promise.all([
		vendasDoMes(f, ctx, p), pedidosDoMes(f, ctx, p), metaDoMes(f),
		b.consultar(`SELECT COUNT(*) AS n FROM ${b.PUB()}.cad_clie WHERE ATIVO = 'S' AND VENDEDOR = :v`, { v: v.codigo }),
		classificacao(v.codigo, prazo.ativo, prazo.atualizar, ctx),
	]);
	// Vendas por dia e empresa (venda líquida do dia), e o total do mês
	const devol = new Map(devolucoes.map((d) => [`${d.data}|${d.empresa}`, numero(d.devolucao)]));
	const soma = { bruto: 0, desconto: 0, devolucao: 0, notas: 0 };
	const porDia = new Map();
	const vendasDia = vendas.map((x) => {
		const k = `${x.data}|${x.empresa}`;
		const devolucao = devol.get(k) || 0;
		devol.delete(k);
		soma.bruto += numero(x.bruto); soma.desconto += numero(x.desconto); soma.devolucao += devolucao; soma.notas += numero(x.notas);
		const liquido = rc.vendaLiquida({ bruto: x.bruto, desconto: x.desconto, devolucao }, p);
		porDia.set(x.data, (porDia.get(x.data) || 0) + liquido);
		return { data: x.data, empresa: numero(x.empresa), total: liquido, quantidade: numero(x.notas) };
	});
	// Dias só com devolução também reduzem o acumulado
	for (const [k, valor] of devol) {
		soma.devolucao += valor;
		const [data, emp] = k.split('|');
		const liquido = rc.vendaLiquida({ devolucao: valor }, p);
		porDia.set(data, (porDia.get(data) || 0) + liquido);
		vendasDia.push({ data, empresa: numero(emp), total: liquido, quantidade: 0 });
	}
	vendasDia.sort((a, b2) => a.data.localeCompare(b2.data) || a.empresa - b2.empresa);
	const dias = r.diasDoMes(m, hoje);
	const liquido = rc.vendaLiquida(soma, p);
	const metaValor = regrasRanque.r2(meta.valor / p.divisor);
	const totalPedidos = pedidos.reduce((s, x) => s + x.total, 0);
	const min = r.minimo({ meta: metaValor, p }, m, hoje);
	const dividir = (x) => rc.truncar(x / p.divisor, p.casas_decimais);
	return {
		vendedor: { codigo: v.codigo, nome: v.nome, apelido: v.apelido },
		filtros: { mes: m.mes, de: m.de, ate: m.ate, empresa },
		parametros: { casas_decimais: p.casas_decimais, divisor: p.divisor, descontar_devolucoes: p.descontar_devolucoes, com_transacoes: p.com_transacoes, tipo_minimo: p.tipo_minimo, prazo_ativo: prazo.ativo, dias_atualizar: prazo.atualizar },
		dias,
		vendas: { ...r.medias({ vendas: liquido, pedidos: totalPedidos, meta: metaValor }, dias), total: liquido, pedidos: rc.truncar(totalPedidos, p.casas_decimais), metas: meta.metas },
		faturamento: ctx.pode.valores
			? { bruto: dividir(soma.bruto), desconto: dividir(soma.desconto), devolucao: p.descontar_devolucoes ? dividir(soma.devolucao) : 0, liquido, notas: soma.notas, minimo: min.valor, minimo_pela_meta: min.pela_meta, abaixo_minimo: min.valor > 0 && liquido < min.valor }
			: { bloqueado: true, notas: soma.notas, abaixo_minimo: min.valor > 0 && liquido < min.valor },
		vendas_dia: vendasDia, pedidos_dia: pedidos,
		grafico: r.grafico(porDia, metaValor, m, hoje),
		limite: { saldo: v.saldo, limite: v.limite, utilizado: v.saldo < 0 ? Math.abs(v.saldo) : 0 },
		carteira: { total: numero(carteiraTotal[0] && carteiraTotal[0].n), ...r.contar(cl.classes), atualizar: cl.atualizar.size },
	};
}

// ---------------------------------------------------------------- cliente (prévia)

/** Contatos, contatos efetuados, frotas e catálogos recebidos do cliente (só da carteira de um vendedor que o usuário vê). */
async function cliente(id, ctx) {
	const codigo = numero(id);
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, VENDEDOR AS vendedor, RETORNO_CONCLUIDO AS concluido,
		IF(DATA_HORA_RETORNO > '1900-01-01', DATE_FORMAT(DATA_HORA_RETORNO, '%Y-%m-%d %H:%i'), NULL) AS retorno FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: codigo });
	if (!c) throw new ErroBaixa(404, 'Cliente não encontrado.');
	const vendedor = numero(c.vendedor);
	if (vendedor !== ctx.usuario.codigo && (!ctx.pode.vendedores || !(await lerVendedor(vendedor, ctx)))) throw new ErroBaixa(404, 'Cliente não encontrado na carteira dos vendedores que você pode ver.');
	const [contatos, efetuados, frotas, catalogos, prev] = await Promise.all([
		b.consultar(`SELECT TRIM(NOME) AS nome, TRIM(SETOR) AS setor, TRIM(TELEFONE) AS telefone, TRIM(CELULAR) AS celular, TRIM(EMAIL) AS email,
			COMPRADOR AS comprador, RECEBER_CATALOGO AS catalogo FROM ${b.PUB()}.cli_cont WHERE CLIENTE = :c ORDER BY COMPRADOR = 'S' DESC, SEQUENCIA LIMIT 30`, { c: codigo }),
		b.consultar(`SELECT DATE_FORMAT(a.DATA_REGISTRO, '%Y-%m-%d') AS data, TIME_FORMAT(a.HORA_REGISTRO, '%H:%i') AS hora, a.\`STATUS\` AS canal, a.EFETIVADO AS efetivado,
			a.MENSAGEM AS mensagem, TRIM(COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME)) AS vendedor
			FROM ${b.PUB()}.cad_clie_auditoria a LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = a.LIG_ID_USUARIO
			WHERE a.LIG_ID_CLIENTE = :c AND a.\`STATUS\` IN (:canais) ORDER BY a.DATA_REGISTRO DESC, a.HORA_REGISTRO DESC LIMIT 10`, { c: codigo, canais: Object.keys(t.CANAIS) }),
		b.consultar(`SELECT TRIM(f.DESCRICAO) AS nome, fc.QUANTIDADE AS quantidade FROM ${b.PRI()}.frotas_clientes fc
			JOIN ${b.PRI()}.frotas f ON f.ID_FROTA = fc.LIG_ID_FROTA WHERE fc.LIG_ID_CLIENTE = :c ORDER BY f.DESCRICAO`, { c: codigo }).catch(() => []),
		b.consultar(`SELECT TRIM(cat.DESCRICAO) AS catalogo, l.ID_LOTE AS lote, lc.ENVIOU AS enviou, DATE_FORMAT(IF(lc.DATA_ENVIO > '1900-01-01', lc.DATA_ENVIO, NULL), '%Y-%m-%d') AS envio
			FROM ${b.PRI()}.catalogos_lista_clientes lc JOIN ${b.PRI()}.catalogos_lote l ON l.ID_LOTE = lc.LIG_ID_LOTE
			JOIN ${b.PRI()}.catalogos cat ON cat.ID = l.LIG_ID_CATALOGO WHERE lc.LIG_ID_CLIENTE = :c ORDER BY l.ID_LOTE DESC LIMIT 10`, { c: codigo }).catch(() => []),
		acoes.previsoes(vendedor).catch(() => ({ mapa: new Map() })),
	]);
	const perde = prev.mapa.get(codigo);
	return {
		codigo,
		retorno: c.retorno ? { data: c.retorno, concluido: c.concluido === 'S', vencido: c.concluido !== 'S' && c.retorno < r.agoraMinuto() } : null,
		perde_em: perde !== undefined && perde <= JANELA ? perde : null,
		pode_retorno: vendedor === ctx.usuario.codigo || Boolean(ctx.pode.contatos_outros),
		contatos: contatos.map((x) => ({ ...x, comprador: x.comprador === 'S', catalogo: x.catalogo === 'S' })),
		contatos_efetuados: efetuados.map((x) => ({ ...x, canal_nome: t.CANAIS[x.canal] || x.canal, efetivado: x.efetivado === 'S', mensagem: String(x.mensagem || '').slice(0, 500) })),
		frotas: frotas.map((x) => ({ nome: x.nome, quantidade: numero(x.quantidade) })),
		catalogos: catalogos.map((x) => ({ catalogo: x.catalogo, lote: numero(x.lote), enviou: x.enviou === 'S', envio: x.envio })),
	};
}

/** Esquece a classificação e a previsão guardadas (depois de uma ação que muda o cliente). */
function limparCache() {
	cacheCarteira.clear();
	acoes.limparCache();
}

module.exports = { opcoes, resumo, carteira, cliente, vendedorDosFiltros, classificacao, lerVendedor, limparCache };
