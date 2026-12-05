const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametrosCliente = require('../../../utils/parametros_cliente');
const { SQL, FROM } = require('../../../controllers/vendas/comissao_gerenciador_filtros');
const itensRelatorio = require('../comissao_itens_relatorio');
const t = require('./tabelas');
const regras = require('./regras');

/*
 * Leituras do Relatório de comissões sobre principal.comis_pgto, com a mesma base SQL (FROM e expressões) do Gerenciador
 * de comissões, para os dois mostrarem os mesmos valores. Como o relatório "s/Faturamento" do desktop, só entram as
 * comissões com vendedor e valor (CP.VEND <> 0 e CP.COMISSAO <> 0), das empresas liberadas para o usuário.
 *
 * Diferenças de propósito do desktop (RelComiss.pas):
 *   - "Cadastro" é a data da comissão (o relatório texto do desktop mostrava a emissão da nota com esse título);
 *   - a base do vendedor e a geral não dobram quando a mesma venda/parcela tem dois vendedores;
 *   - "sobre pedido": a coluna Pedido (pedidos da nota em pedidos_nf) com o valor de cada comissão a pagar; o desktop
 *     repetia os totais do pedido inteiro (vend_orca) em cada parcela e em cada nota do pedido;
 *   - o total de parcelas da nota é a maior parcela (como o desktop), não a quantidade de títulos.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { replacements, type: QueryTypes.SELECT });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const escaparLike = (p) => `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const dataSel = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;

const COLUNA_PERIODO = { cadastro: 'CP.DATA_CADASTRO', vencimento: 'CP.VENCIMENTO', pagamento: 'CP.DATA_PGTO', titulo: SQL.PGTO_TITULO, liberacao: 'CP.DATA_LIB' };

/* ---------- estrutura e parâmetros ---------- */

const cache = bancoEmpresa.porEmpresa(() => ({ placa: null }));
/** cad_nf.VEICULO existe nesta base? (a coluna Placa do desktop, nas empresas de oficina) */
async function temPlaca() {
	const c = cache();
	if (c.placa === null) c.placa = (await parametrosCliente.colunasExistentes('cad_nf', ['VEICULO']).catch(() => [])).length > 0;
	return c.placa;
}

async function parametros() {
	const colunas = await parametrosCliente.colunasExistentes('parametros', ['COMIS_ORC', 'TIPO_PGTO_COMIS']).catch(() => []);
	const [p] = colunas.length ? await consultar(`SELECT ${colunas.join(', ')} FROM ${PRI()}.parametros LIMIT 1`) : [{}];
	const v = (c, padrao) => String((p && p[c]) || padrao).trim().toUpperCase();
	return { sobre_pedido: v('COMIS_ORC', 'N') === 'S', por_parcela: v('TIPO_PGTO_COMIS', 'F') === 'P' };
}

/** Opções da tela: empresas liberadas, parâmetros e se alguma empresa é oficina (coluna Placa). */
async function opcoesTela(ctx) {
	const [empresas, par] = await Promise.all([
		consultar(`SELECT FILIAL AS codigo, TRIM(NOME_REDUZ) AS nome, IFNULL(SISTEMA, '') AS sistema FROM ${PRI()}.empresas WHERE 1 = 1 ${ctx.filiaisEmpresa} ORDER BY FILIAL`)
			.catch(() => consultar(`SELECT FILIAL AS codigo, TRIM(NOME_REDUZ) AS nome, '' AS sistema FROM ${PRI()}.empresas WHERE 1 = 1 ${ctx.filiaisEmpresa} ORDER BY FILIAL`)),
		parametros(),
	]);
	return {
		empresas: empresas.map((e) => ({ codigo: Number(e.codigo), texto: `${String(e.codigo).padStart(3, '0')} - ${e.nome || ''}` })),
		oficina: empresas.some((e) => String(e.sistema).toUpperCase() === 'O') && await temPlaca(),
		parametros: par,
	};
}

/* ---------- condições ---------- */

/**
 * WHERE dos filtros. `ctx`: { filiais (condição sobre a empresa da comissão), vendedorTravado (sem 072.02: o próprio
 * usuário), empresasLiberadas (null = todas) }.
 */
function condicoes(f, ctx) {
	const where = ['CP.VEND <> 0', 'CP.COMISSAO <> 0'];
	const repl = {};
	if (ctx.filiais) where.push(ctx.filiais.replace(/^ AND /, ''));
	const vendedor = ctx.vendedorTravado || f.vendedor;
	if (vendedor) { where.push('CP.VEND = :vendedor'); repl.vendedor = vendedor; }
	if (f.empresa) {
		if (ctx.empresasLiberadas && !ctx.empresasLiberadas.includes(f.empresa)) throw regras.erro(403, 'Esta empresa não está liberada para você.');
		where.push(`${SQL.FILIAL} = :empresa`); repl.empresa = f.empresa;
	}
	if (f.liberado) { where.push('CP.LIBERADO = :liberado'); repl.liberado = f.liberado; }
	if (f.pago === 'S') where.push(SQL.PAGA);
	else if (f.pago === 'N') where.push(`NOT ${SQL.PAGA}`);
	for (const [p, { de, ate }] of Object.entries(f.periodos)) {
		if (de) { where.push(`${COLUNA_PERIODO[p]} >= :${p}_de`); repl[`${p}_de`] = de; }
		if (ate) { where.push(`${COLUNA_PERIODO[p]} < DATE_ADD(:${p}_ate, INTERVAL 1 DAY)`); repl[`${p}_ate`] = ate; }
	}
	if (f.atacado_varejo) { where.push('C.ATAC_VAREJO = :atacado_varejo'); repl.atacado_varejo = f.atacado_varejo; }
	f.texto.split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = [`C.NOME LIKE :t${i}`, `C.APELIDO LIKE :t${i}`, `V.NOME LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`N.CODIGO_CLI_FOR = :n${i}`, `N.NUMERO_NF = :n${i}`, `CP.VEND = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	return { where: where.join(' AND '), repl };
}

const ORDEM = (o) => `${o.ordem === 'codigo' ? 'CP.VEND' : `${SQL.VENDEDOR_NOME}, CP.VEND`}, CP.DATA_CADASTRO, S.NOME, N.NUMERO_NF, CP.COD_REC, CP.CODIGO`;

const SELECT = (base, placa) => `CP.CODIGO AS codigo, CP.VEND AS vendedor, ${SQL.VENDEDOR_NOME} AS vendedor_nome, IF(V.TIPO = 'I', 1, 0) AS indicacao,
	${SQL.FILIAL} AS filial, CP.COD_NF AS nota, CP.COD_REC AS titulo_receber, TRIM(S.NOME) AS serie, N.NUMERO_NF AS numero_nf, ${dataSel('N.DATA_EMISSAO')} AS emissao,
	N.CODIGO_CLI_FOR AS cliente, NULLIF(TRIM(C.NOME), '') AS cliente_nome, NULLIF(TRIM(C.APELIDO), '') AS cliente_fantasia,
	NULLIF(CONCAT_WS('-', NULLIF(TRIM(C.CIDADE), ''), NULLIF(TRIM(C.ESTADO), '')), '') AS cidade_uf,
	${dataSel('CP.DATA_CADASTRO')} AS data_cadastro, ${dataSel('CP.VENCIMENTO')} AS vencimento, ${base} AS base, CP.COMISSAO AS comissao,
	CP.comis_paga AS comissao_paga, ${dataSel('CP.DATA_PGTO')} AS data_pgto, CP.LIBERADO AS liberado, ${dataSel('CP.DATA_LIB')} AS data_lib,
	R.PARCELA AS parcela, N.PEDIDO AS pedido_nota, T.ENT_SAI AS ent_sai, N.CANCELADA AS cancelada,
	${placa ? `(SELECT TRIM(CV.PLACA) FROM ${PUB()}.cad_veic CV WHERE CV.CODIGO = N.VEICULO AND N.VEICULO > 0 LIMIT 1)` : 'NULL'} AS placa`;

/** Maior parcela de cada nota (a coluna Parcela "n/total" do desktop). */
async function parcelasDasNotas(linhas) {
	const notas = [...new Set(linhas.filter((l) => Number(l.titulo_receber) > 0).map((l) => Number(l.nota)))];
	const mapa = new Map();
	for (let i = 0; i < notas.length; i += 1000) {
		const r = await consultar(`SELECT CHAVE_MVTO AS nota, MAX(PARCELA) AS total FROM ${FIN()}.ct_receb WHERE CHAVE_MVTO IN (:notas) GROUP BY CHAVE_MVTO`, { notas: notas.slice(i, i + 1000) });
		for (const x of r) mapa.set(Number(x.nota), Number(x.total));
	}
	return mapa;
}

/** Pedidos de cada nota (pedidos_nf; sem ligação, o pedido gravado na nota). */
async function pedidosDasNotas(linhas) {
	const notas = [...new Set(linhas.map((l) => Number(l.nota)).filter((n) => n > 0))];
	const mapa = new Map();
	for (let i = 0; i < notas.length; i += 1000) {
		const r = await consultar(`SELECT NF AS nota, PEDIDO AS pedido FROM ${PRI()}.pedidos_nf WHERE NF IN (:notas) AND PEDIDO > 0 ORDER BY NF, PEDIDO`, { notas: notas.slice(i, i + 1000) }).catch(() => []);
		for (const x of r) {
			if (!mapa.has(Number(x.nota))) mapa.set(Number(x.nota), []);
			if (!mapa.get(Number(x.nota)).includes(Number(x.pedido))) mapa.get(Number(x.nota)).push(Number(x.pedido));
		}
	}
	return mapa;
}

/** Linha no formato da tela, do PDF e da planilha. */
function formatar(l, o, { parcelas, pedidos }) {
	const base = Number(l.base) || 0;
	const comissao = Number(l.comissao) || 0;
	const cliente = (o.cliente === 'fantasia' ? l.cliente_fantasia || l.cliente_nome : l.cliente_nome || l.cliente_fantasia) || '';
	const doPedido = pedidos ? (pedidos.get(Number(l.nota)) || (Number(l.pedido_nota) > 0 ? [Number(l.pedido_nota)] : [])) : null;
	return {
		codigo: Number(l.codigo), vendedor: Number(l.vendedor), vendedor_nome: l.vendedor_nome || '', indicacao: Number(l.indicacao) === 1,
		filial: Number(l.filial) || 0, nota: Number(l.nota) || 0, titulo_receber: Number(l.titulo_receber) || 0,
		faturamento: l.numero_nf ? `${l.serie ? `${l.serie}-` : ''}${String(l.numero_nf).padStart(9, '0')}` : '(faturamento excluído)', emissao: l.emissao || '',
		cliente: l.cliente ? `${l.cliente} - ${cliente}` : cliente, cidade_uf: l.cidade_uf || '', data_cadastro: l.data_cadastro || '', vencimento: l.vencimento || '',
		base: r2(base), comissao: r2(comissao), percentual: r2(base) !== 0 ? Math.round((comissao * 100 / base) * 100) / 100 : 0, comissao_paga: r2(l.comissao_paga),
		data_pgto: l.data_pgto || '', liberado: l.liberado === 'S', data_lib: l.data_lib || '',
		parcela: o.parcela && Number(l.titulo_receber) > 0 && l.parcela !== null ? `${l.parcela}/${parcelas.get(Number(l.nota)) || l.parcela}` : '',
		pedidos: doPedido, placa: l.placa || '', devolucao: l.ent_sai === 'E' || comissao < 0, cancelada: l.cancelada === 'S',
	};
}

async function ler(f, o, ctx, limite, { offset = 0 } = {}) {
	const cond = condicoes(f, ctx);
	const base = o.base === 'efetiva' ? SQL.BASE_EFETIVA : SQL.BASE_VENDA;
	const linhas = await consultar(`SELECT ${SELECT(base, await temPlaca())} ${FROM()} WHERE ${cond.where} ORDER BY ${ORDEM(o)} LIMIT ${limite + 1} OFFSET ${offset}`, cond.repl);
	const limitado = linhas.length > limite;
	if (limitado) linhas.pop();
	const [parcelas, pedidos] = await Promise.all([o.parcela ? parcelasDasNotas(linhas) : new Map(), o.pedido ? pedidosDasNotas(linhas) : null]);
	return { linhas: linhas.map((l) => formatar(l, o, { parcelas, pedidos })), limitado, cond };
}

/** Totais dos filtrados: base uma vez por venda/parcela no modo "venda/parcela". */
async function totaisSql(cond, o) {
	const [s] = await consultar(`SELECT COUNT(*) AS quantidade, IFNULL(SUM(CP.COMISSAO), 0) AS comissao, IFNULL(SUM(CP.comis_paga), 0) AS paga,
		IFNULL(SUM(CP.BASE), 0) AS base_efetiva ${FROM()} WHERE ${cond.where}`, cond.repl);
	let base = Number(s.base_efetiva);
	if (o.base === 'venda') {
		const [b] = await consultar(`SELECT IFNULL(SUM(x.b), 0) AS base FROM (SELECT MAX(${SQL.BASE_VENDA}) AS b ${FROM()} WHERE ${cond.where} GROUP BY CP.COD_NF, CP.COD_REC) x`, cond.repl);
		base = Number(b.base);
	}
	const comissao = r2(s.comissao);
	return { quantidade: Number(s.quantidade), base: r2(base), comissao, paga: r2(s.paga), percentual: r2(base) !== 0 ? Math.round((comissao * 100 / base) * 100) / 100 : 0 };
}

/** Lista da tela (paginada) com os totais dos filtrados. */
async function listar(q, ctx) {
	const f = regras.filtros(q);
	const o = regras.opcoes(q, ctx.pode);
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), t.LIMITES.pagina);
	const { linhas, cond } = await ler(f, o, ctx, limite, { offset: Math.max(parseInt(q.offset, 10) || 0, 0) });
	return { totais: await totaisSql(cond, o), data: linhas, opcoes: o };
}

/** Relatório (PDF): as comissões agrupadas por vendedor, com os totais e, se pedido, os produtos e serviços. */
async function relatorio(q, ctx) {
	const f = regras.filtros(q);
	const o = regras.opcoes(q, ctx.pode);
	const { linhas, limitado } = await ler(f, o, ctx, o.itens ? t.LIMITES.relatorio_itens : t.LIMITES.relatorio);
	if (o.itens && linhas.length) {
		const itens = await itensRelatorio.itensDasComissoes(linhas, { totalDesconto: !!ctx.pode.totalDesconto });
		for (const l of linhas) l.itens = itens.get(l.codigo) || [];
	}
	return { ...regras.agrupar(linhas, o.base), limitado, limite: o.itens ? t.LIMITES.relatorio_itens : t.LIMITES.relatorio, opcoes: o, descricao: regras.descrever(f, o, await nomes(f, ctx)) };
}

/** Planilha: uma linha por comissão e, se pedido, os itens. */
async function planilha(q, ctx) {
	const f = regras.filtros(q);
	const o = regras.opcoes(q, ctx.pode);
	const { linhas, limitado } = await ler(f, o, ctx, t.LIMITES.planilha);
	if (o.itens && linhas.length) {
		const itens = await itensRelatorio.itensDasComissoes(linhas.slice(0, t.LIMITES.relatorio), { totalDesconto: !!ctx.pode.totalDesconto });
		for (const l of linhas) l.itens = itens.get(l.codigo) || [];
	}
	return { linhas, limitado, opcoes: o, geral: regras.totais(linhas, o.base), descricao: regras.descrever(f, o, await nomes(f, ctx)) };
}

/** Nomes da empresa e do vendedor para o texto dos filtros. */
async function nomes(f, ctx) {
	const vendedor = ctx.vendedorTravado || f.vendedor;
	const [e] = f.empresa ? await consultar(`SELECT TRIM(NOME_REDUZ) AS n FROM ${PRI()}.empresas WHERE FILIAL = :c`, { c: f.empresa }) : [];
	const [v] = vendedor ? await consultar(`SELECT TRIM(NOME) AS n FROM ${PUB()}.cad_vend WHERE CODIGO = :c`, { c: vendedor }) : [];
	return { empresa: f.empresa ? `${String(f.empresa).padStart(3, '0')} - ${e ? e.n : ''}` : '', vendedor: vendedor ? `${vendedor} - ${v ? v.n : ''}` : '' };
}

module.exports = { opcoesTela, parametros, condicoes, listar, relatorio, planilha, formatar };
