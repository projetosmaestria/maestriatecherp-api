const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { texto, inteiro, r2 } = require('../../../utils/valores');
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Leituras do Relatório Gerenciador de Faturamento (só SELECT): opções da tela, lista paginada com os totais, o
 * relatório (com os grupos e os detalhes de cada nota) e as linhas das planilhas do desktop.
 *
 * ctx: { visivelNotas (condição de cad_nf "CN" que o usuário pode ver: empresas liberadas, 033.17, transações e
 * fornecedores do colaborador), filiaisEmpresa (' AND e.FILIAL IN (...)'), modoNome (parâmetro EXIBIR_NOME_CLI_FOR_GERENC) }.
 *
 * A consulta das notas é uma tabela derivada "x" com uma linha por nota; os itens, serviços, parcelas e vendedores
 * vêm em consultas à parte, pelos códigos das notas.
 */

const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;
const numero = (v) => Number(v) || 0;
const semCrase = (banco) => String(banco).replace(/`/g, '');
const bancos = () => ({ pri: b.PRI(), pub: b.PUB(), fin: b.FIN() });

/** Colunas que nem todo banco tem (transacoes.GERAR_BI falta em um), lidas uma vez por empresa. */
const cache = bancoEmpresa.porEmpresa(() => ({ estrutura: null }));
function estrutura() {
	const c = cache();
	if (!c.estrutura) {
		c.estrutura = b.consultar(`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'transacoes' AND COLUMN_NAME = 'GERAR_BI'`,
			{ banco: semCrase(b.PRI()) })
			.then((l) => ({ gerarBi: l.length > 0 }))
			.catch((e) => { c.estrutura = null; throw e; });
	}
	return c.estrutura;
}

// ---------------------------------------------------------------- consulta das notas

/** CFOP do 1º item da nota (ou do 1º serviço). */
const cfopDaNota = (codigo) => `COALESCE((SELECT NULLIF(TRIM(MP.CFOP), '') FROM ${b.PRI()}.mvto_produtos MP WHERE MP.CHAVE_MVTO = ${codigo} AND MP.TIPO = 'F' ORDER BY MP.ITEM LIMIT 1),
	(SELECT NULLIF(TRIM(MS.CFOP), '') FROM ${b.PRI()}.mvto_servicos MS WHERE MS.CHAVE_MVTO = ${codigo} ORDER BY MS.ITEM LIMIT 1), '')`;

/**
 * SELECT interno (uma linha por nota) com os filtros. extras: custos (custo dos produtos e serviços), parcelas (soma
 * das parcelas), projeto (projeto da 1ª parcela), setor (setor do 1º item), sinal (valores da devolução de venda
 * negativos: a lista e o relatório; as planilhas tratam o sinal à parte, como as do desktop).
 */
function consultaNotas(f, ctx, extras = {}) {
	const { pri, pub, fin } = bancos();
	const c = regras.condicoes(f, { pri, pub, fin });
	const itens = regras.statusItens(f);
	const valor = (expr) => (extras.sinal ? `${expr} * ${regras.SINAL_DEVOLUCAO}` : expr);
	const produtos = f.status_produtos
		? `COALESCE((SELECT SUM(MP.TOTAL) FROM ${pri}.mvto_produtos MP WHERE MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F'${itens}), 0)`
		: 'CN.TOTAL_PRODUTOS';
	const colunas = [
		'CN.CODIGO AS id', 'CN.FILIAL AS filial', 'CN.SERIE AS serie', 'TRIM(S.NOME) AS serie_nome', 'CN.NUMERO_NF AS numero',
		`${DATA('CN.DATA_EMISSAO')} AS emissao`, `${DATA('CN.DATA_SAIDA_ENTRADA')} AS saida`,
		'CN.CLI_FOR AS cli_for', 'CN.CODIGO_CLI_FOR AS clifor', `${regras.nomeCliFor(ctx.modoNome)} AS clifor_nome`,
		"TRIM(IF(CN.CLI_FOR = 'C', C.CPF, F.CNPJ)) AS documento",
		"CONCAT_WS(' / ', NULLIF(TRIM(IF(CN.CLI_FOR = 'C', C.TELEFONE_COM, F.TELEFONE)), ''), NULLIF(TRIM(IF(CN.CLI_FOR = 'C', C.CELULAR, F.CELULAR)), '')) AS telefone",
		'CN.TRANSACAO AS transacao', 'TRIM(T.NOME) AS transacao_nome', 'T.ENT_SAI AS ent_sai', 'T.TIPO AS tipo', 'T.GERA_FINANCEIRO AS gera_financeiro',
		'CN.VEND1 AS vendedor', `${regras.nomeVendedor(f.nome_vendedor)} AS vendedor_nome`, 'TRIM(V.PLACA) AS placa', 'CN.PEDIDO AS pedido',
		`${valor('CN.TOTAL_PRODUTOS')} AS total_produtos_nota`, `${valor(produtos)} AS produtos`, `${valor('CN.DESC_PROD')} AS desc_prod`, `${valor('CN.TOTAL_SERVICOS')} AS servicos`, `${valor('CN.DESC_SERV')} AS desc_serv`,
		`${valor('CN.VALOR_FRETE')} AS frete`, `${valor('CN.VALOR_OUTRAS_DESPESAS')} AS outras_despesas`, `${valor('CN.VALOR_SEGURO')} AS seguro`, `${valor('CN.VALOR_ICMS_SUB')} AS icms_st`, `${valor('CN.TOTAL_NF')} AS total`,
		`${valor('CN.VALOR_ICMS')} AS icms`, `${valor('CN.PIS_DEST')} AS pis`, `${valor('CN.COFINS_DEST')} AS cofins`, `${valor('CN.CSLL_DEST')} AS csll`, `${valor('CN.IRRF')} AS irrf`, `${valor('CN.ISSQN')} AS iss`, `${valor('CN.ISSQN_RETIDO')} AS iss_retido`,
		'CN.CENTRO_CUSTO AS plano', 'TRIM(PLA.NOME) AS plano_nome', 'CN.DEPART AS centro_custo',
		'CN.TRANSPORTADORA AS transportadora', 'TRIM(TRA.RAZAO_SOCIAL) AS transportadora_nome', 'CN.CANCELADA AS cancelada', 'CN.SITUACAO_NFE AS situacao',
		// As somas, a contagem e a página da grid (que calcula só o das notas da página) não pedem o CFOP de cada nota
		extras.cfop === false ? "'' AS cfop" : `${cfopDaNota('CN.CODIGO')} AS cfop`,
	];
	if (extras.custos) {
		colunas.push(`${valor(`COALESCE((SELECT SUM(MP.CUSTO_MEDIO * MP.QUANTIDADE / IF(MP.FATOR_QTDE > 0, MP.FATOR_QTDE, 1)) FROM ${pri}.mvto_produtos MP
			WHERE MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F'${itens}), 0)`)} AS custo_prod`);
		colunas.push(`${valor(`COALESCE((SELECT SUM(MS.CUSTO_MEDIO * MS.QUANTIDADE) FROM ${pri}.mvto_servicos MS WHERE MS.CHAVE_MVTO = CN.CODIGO), 0)`)} AS custo_serv`);
	}
	if (extras.parcelas) colunas.push(`${regras.somaParcelas(fin)} AS parcelas`);
	colunas.push(`${extras.projeto ? regras.projetoDaNota(fin) : 'NULL'} AS projeto`);
	if (extras.setor) colunas.push(`(SELECT MP.SETOR FROM ${pri}.mvto_produtos MP WHERE MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F' ORDER BY MP.ITEM LIMIT 1) AS setor`);
	const sql = `SELECT ${colunas.join(',\n\t\t')}
		FROM ${pri}.cad_nf CN
		LEFT JOIN ${pri}.series S ON S.CODIGO = CN.SERIE
		LEFT JOIN ${pri}.transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL
		LEFT JOIN ${pub}.cad_clie C ON C.CODIGO = CN.CODIGO_CLI_FOR AND CN.CLI_FOR = 'C'
		LEFT JOIN ${pub}.cad_forn F ON F.CODIGO = CN.CODIGO_CLI_FOR AND CN.CLI_FOR = 'F'
		LEFT JOIN ${pub}.cad_vend CV ON CV.CODIGO = CN.VEND1
		LEFT JOIN ${pub}.cad_veic V ON V.CODIGO = CN.VEICULO
		LEFT JOIN ${pub}.cad_forn TRA ON TRA.CODIGO = CN.TRANSPORTADORA AND CN.TRANSPORTADORA > 0
		LEFT JOIN ${pri}.plano_financeiro PLA ON PLA.CODIGO = CN.CENTRO_CUSTO AND CN.CENTRO_CUSTO > 0
		WHERE ${c.sql}${ctx.visivelNotas || ''}`;
	return { sql, params: c.params };
}

/** SELECT externo sobre a tabela derivada: as colunas de x, o projeto e o grupo escolhido. */
function consultaCompleta(f, ctx, extras = {}) {
	const interna = consultaNotas(f, ctx, { ...extras, projeto: extras.projeto || f.agrupar === 'projeto' });
	const grupo = regras.expressaoGrupo(f.agrupar);
	const sql = `SELECT x.*, TRIM(PP.DESCRICAO) AS projeto_nome${grupo ? `, ${grupo.chave} AS grupo_chave, ${grupo.nome} AS grupo_nome` : ''}
		FROM (${interna.sql}) x
		LEFT JOIN ${b.PUB()}.projeto PP ON PP.ID_PROJETO = x.projeto`;
	return { sql, params: interna.params };
}

function linhaNota(l) {
	const v = {
		id: numero(l.id), filial: numero(l.filial), serie: numero(l.serie), serie_nome: l.serie_nome || '', numero: numero(l.numero), emissao: l.emissao, saida: l.saida,
		cli_for: l.cli_for, clifor: numero(l.clifor), clifor_nome: l.clifor_nome || '', documento: l.documento || '', telefone: l.telefone || '',
		transacao: numero(l.transacao), transacao_nome: l.transacao_nome || '', ent_sai: l.ent_sai || '', tipo: l.tipo || '', gera_financeiro: l.gera_financeiro === 'S',
		vendedor: numero(l.vendedor), vendedor_nome: l.vendedor_nome || '', placa: l.placa || '', pedido: numero(l.pedido),
		total_produtos_nota: r2(l.total_produtos_nota), produtos: r2(l.produtos), desc_prod: r2(l.desc_prod), servicos: r2(l.servicos), desc_serv: r2(l.desc_serv),
		frete: r2(l.frete), outras_despesas: r2(l.outras_despesas), seguro: r2(l.seguro), icms_st: r2(l.icms_st), total: r2(l.total), icms: r2(l.icms),
		pis: r2(l.pis), cofins: r2(l.cofins), csll: r2(l.csll), irrf: r2(l.irrf), iss: r2(l.iss), iss_retido: r2(l.iss_retido),
		plano: numero(l.plano), plano_nome: l.plano_nome || '', centro_custo: numero(l.centro_custo),
		transportadora: numero(l.transportadora), transportadora_nome: l.transportadora_nome || '', cancelada: l.cancelada === 'S', situacao: l.situacao || '', cfop: l.cfop_nota ?? l.cfop ?? '',
		projeto: numero(l.projeto), projeto_nome: l.projeto_nome || '',
	};
	v.outros = regras.outros(v);
	if (l.custo_prod !== undefined) { v.custo_prod = r2(l.custo_prod); v.custo_serv = r2(l.custo_serv); }
	if (l.parcelas !== undefined) v.parcelas = l.parcelas === null ? null : r2(l.parcelas);
	if (l.setor !== undefined) v.setor = numero(l.setor);
	if (l.grupo_chave !== undefined) { v.grupo_chave = l.grupo_chave === null ? '' : String(l.grupo_chave); v.grupo_nome = l.grupo_nome || ''; }
	return v;
}

const ctxPadrao = (ctx = {}) => ({ visivelNotas: '', filiaisEmpresa: '', modoNome: 'R', ...ctx });

/** Filtros normalizados; sem nome escolhido para o cliente/fornecedor vale o parâmetro do sistema. */
function filtrosDe(q, ctx) {
	const f = regras.normalizarFiltros(q);
	const c = ctxPadrao(ctx);
	return { f, c: { ...c, modoNome: f.nome_clifor || c.modoNome } };
}

// ---------------------------------------------------------------- opções

/** Empresas liberadas, transações (com as séries e se são de vendas BI), séries, marcas e as listas fixas. */
async function opcoes(ctx = {}) {
	const c = ctxPadrao(ctx);
	const e = await estrutura();
	const [empresas, transacoes, series, marcas] = await Promise.all([
		b.consultar(`SELECT e.FILIAL AS codigo, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.RAZAO_SOCIAL)) AS nome FROM ${b.PRI()}.empresas e WHERE 1 = 1 ${c.filiaisEmpresa} ORDER BY e.FILIAL`),
		b.consultar(`SELECT FILIAL AS filial, CODIGO AS codigo, TRIM(NOME) AS nome, TIPO AS tipo, ENT_SAI AS ent_sai, ${e.gerarBi ? 'GERAR_BI' : "'N'"} AS gerar_bi,
			SERIE1 AS s1, SERIE2 AS s2, SERIE3 AS s3, SERIE4 AS s4, SERIE5 AS s5 FROM ${b.PRI()}.transacoes WHERE CODIGO > 0 ORDER BY FILIAL, NOME`),
		b.consultar(`SELECT FILIAL AS filial, CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PRI()}.series WHERE CODIGO > 0 ORDER BY FILIAL, NOME`),
		b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome FROM ${b.PUB()}.cad_pmar WHERE CODIGO > 0 ORDER BY DESCRICAO LIMIT 5000`),
	]);
	const liberadas = new Set(empresas.map((x) => numero(x.codigo)));
	return {
		empresas: empresas.map((x) => ({ codigo: numero(x.codigo), texto: `${String(x.codigo).padStart(3, '0')} - ${x.nome || ''}` })),
		transacoes: transacoes.filter((x) => liberadas.has(numero(x.filial))).map((x) => {
			const s = [x.s1, x.s2, x.s3, x.s4, x.s5].map(numero).filter(Boolean);
			return { filial: numero(x.filial), codigo: numero(x.codigo), nome: x.nome || '', tipo: x.tipo || '', ent_sai: x.ent_sai || '', series: [...new Set(s)], vendas_bi: x.gerar_bi === 'S' && s.length > 0 };
		}),
		series: series.filter((x) => liberadas.has(numero(x.filial))).map((x) => ({ filial: numero(x.filial), codigo: numero(x.codigo), nome: x.nome || '' })),
		marcas: marcas.map((x) => ({ codigo: numero(x.codigo), nome: x.nome || '' })),
		nome_clifor_padrao: c.modoNome,
		tipos: t.TIPOS, situacoes: t.SITUACOES, datas: t.DATAS, ent_sai: t.ENT_SAI, ordens: t.ORDENS, agrupamentos: t.AGRUPAMENTOS, nomes_clifor: t.NOMES_CLIFOR,
		nomes_vendedor: t.NOMES_VENDEDOR, contatos: t.CONTATOS, status_produto: t.STATUS_PRODUTO, codigos_produto: t.CODIGOS_PRODUTO, detalhes: t.DETALHES,
		planilhas: t.PLANILHAS, limites: t.LIMITES,
	};
}

/** Subgrupos de um grupo de produtos (filtro das planilhas de produtos). */
async function subgrupos(grupo) {
	const g = inteiro(grupo);
	if (!g) return [];
	const l = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome FROM ${b.PUB()}.subgrupos WHERE COD_GRUPO = :g ORDER BY DESCRICAO`, { g });
	return l.map((x) => ({ codigo: numero(x.codigo), nome: x.nome || '' }));
}

// ---------------------------------------------------------------- lista

const ORDENS_GRID = {
	numero: 'x.serie_nome, x.numero', emissao: 'x.emissao', saida: 'x.saida', clifor_nome: 'x.clifor_nome', transacao_nome: 'x.transacao_nome', vendedor_nome: 'x.vendedor_nome',
	produtos: 'x.produtos', servicos: 'x.servicos', frete: 'x.frete', total: 'x.total', cfop: 'x.cfop', pedido: 'x.pedido',
};
function ordemGrid(q, f) {
	try {
		const o = JSON.parse(q.ordem_grid || '[]')[0];
		const dir = o && String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (o && ORDENS_GRID[o.campo]) return `${ORDENS_GRID[o.campo].split(', ').map((c) => `${c} ${dir}`).join(', ')}, x.id ${dir}`;
	} catch (e) { /* ordem inválida: a escolhida nos filtros */ }
	return regras.ordemSql({ ...f, agrupar: '' });
}

const SOMAS_SQL = `COUNT(*) AS quantidade, SUM(x.produtos) AS produtos, SUM(x.desc_prod) AS desc_prod, SUM(x.servicos) AS servicos, SUM(x.desc_serv) AS desc_serv,
	SUM(x.frete) AS frete, SUM(x.total) AS total, SUM(x.icms) AS icms,
	SUM(x.total - (x.total_produtos_nota + x.servicos + x.frete - x.desc_prod - x.desc_serv)) AS outros,
	SUM(IF(x.ent_sai = 'E', x.total, 0)) AS entradas, SUM(IF(x.ent_sai = 'E', 0, x.total)) AS saidas`;

/** Lista paginada com os totais de todas as notas dos filtros: { total, totais, data, filtros }. */
async function listar(q = {}, ctx = {}) {
	const { f, c } = filtrosDe(q, ctx);
	const interna = consultaNotas(f, c, { sinal: true });
	const somas = consultaNotas(f, c, { cfop: false, sinal: true });
	const [s] = await b.consultar(`SELECT ${SOMAS_SQL} FROM (${somas.sql}) x`, somas.params);
	const totais = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, k === 'quantidade' ? numero(v) : r2(v)]));
	const limite = Math.min(Math.max(Number(q.limit) || 50, 1), t.LIMITES.pagina);
	const offset = Math.max(Number(q.offset) || 0, 0);
	// Ordenando pelo CFOP ele entra na consulta; senão, só as notas da página calculam o CFOP
	const ordem = ordemGrid(q, f);
	const pagina = ordem.includes('x.cfop')
		? `SELECT x.* FROM (${interna.sql}) x ORDER BY ${ordem} LIMIT ${limite} OFFSET ${offset}`
		: `SELECT y.*, ${cfopDaNota('y.id')} AS cfop_nota FROM (SELECT x.* FROM (${somas.sql}) x ORDER BY ${ordem} LIMIT ${limite} OFFSET ${offset}) y
			ORDER BY ${ordem.replace(/\bx\./g, 'y.')}`;
	const linhas = totais.quantidade ? await b.consultar(pagina, interna.params) : [];
	return { total: totais.quantidade, totais, data: linhas.map(linhaNota), filtros: f };
}

// ---------------------------------------------------------------- relatório

/** Lotes de códigos para as consultas dos detalhes. */
async function porLotes(ids, consultar, tamanho = 1000) {
	const saida = [];
	for (let i = 0; i < ids.length; i += tamanho) saida.push(...await consultar(ids.slice(i, i + tamanho)));
	return saida;
}
const agrupado = (linhas, chave = 'nota') => linhas.reduce((m, l) => { const k = numero(l[chave]); if (!m.has(k)) m.set(k, []); m.get(k).push(l); return m; }, new Map());

/** Código do produto mostrado no relatório, conforme a opção (o grupo Exibir código do desktop). */
const COLUNA_CODIGO = { codigo: 'CP.CODIGO', barras: 'CP.NUM_FABRICANTE', ident1: 'CP.NUM_ORIGINAL', outro: 'CP.OUTRO_COD' };

async function produtosDasNotas(ids, f) {
	const pub = b.PUB();
	const referencia = f.codigo_produto === 'referencia';
	const codigo = referencia
		? `COALESCE((SELECT NULLIF(TRIM(PR.REFERENCIA), '') FROM ${pub}.cad_prod_referencia PR WHERE PR.LIG_COD_PRODUTO = CP.CODIGO ORDER BY PR.COD_PROD_REFERENCIA LIMIT 1), CP.CODIGO)`
		: `TRIM(${COLUNA_CODIGO[f.codigo_produto]})`;
	const descricao = referencia
		? `COALESCE((SELECT NULLIF(TRIM(R.DESCRICAO), '') FROM ${pub}.cad_prod_referencia PR JOIN ${pub}.referencia R ON R.COD_REFERENCIA = PR.LIG_COD_REFERENCIA
			WHERE PR.LIG_COD_PRODUTO = CP.CODIGO ORDER BY PR.COD_PROD_REFERENCIA LIMIT 1), TRIM(CP.DESCRICAO))`
		: 'TRIM(CP.DESCRICAO)';
	return porLotes(ids, (lote) => b.consultar(`SELECT MP.CHAVE_MVTO AS nota, MP.ITEM AS item, CP.CODIGO AS produto, ${codigo} AS codigo, ${descricao} AS descricao,
		TRIM(MP.UNIDADE) AS unidade, MP.QUANTIDADE / IF(MP.FATOR_QTDE > 0, MP.FATOR_QTDE, 1) AS quantidade, MP.VALOR_UNITARIO * IF(MP.FATOR_VAL > 0, MP.FATOR_VAL, 1) AS unitario,
		MP.TOTAL - MP.VALOR_DESCONTO AS total, TRIM(MP.CFOP) AS cfop, MP.ALIQ_ICMS AS aliq_icms, MP.INCI_ICMS AS inci_icms, MP.ALIQ_VAL_IPI AS ipi,
		MP.ALIQ_COFINS * (MP.TOTAL - MP.VALOR_DESCONTO) / 100 AS cofins, MP.ALIQ_PIS * (MP.TOTAL - MP.VALOR_DESCONTO) / 100 AS pis, MP.COD_TABELA AS tabela
		FROM ${b.PRI()}.mvto_produtos MP LEFT JOIN ${pub}.cad_prod CP ON CP.CODIGO = MP.PRODUTO
		WHERE MP.CHAVE_MVTO IN (:lote) AND MP.TIPO = 'F'${regras.statusItens(f)} ORDER BY MP.CHAVE_MVTO, MP.ITEM`, { lote, status_produtos: f.status_produtos }));
}

const servicosDasNotas = (ids) => porLotes(ids, (lote) => b.consultar(`SELECT MS.CHAVE_MVTO AS nota, MS.ITEM AS item, CS.CODIGO AS codigo, TRIM(CS.APLICACAO) AS descricao,
	MS.QUANTIDADE AS quantidade, MS.VALOR_UNITARIO AS unitario, MS.TOTAL - MS.VALOR_DESCONTO AS total, TRIM(MS.CFOP) AS cfop,
	MS.ALIQ_COFINS * (MS.TOTAL - MS.VALOR_DESCONTO) / 100 AS cofins, MS.ALIQ_PIS * (MS.TOTAL - MS.VALOR_DESCONTO) / 100 AS pis
	FROM ${b.PRI()}.mvto_servicos MS LEFT JOIN ${b.PUB()}.cad_serv CS ON CS.CODIGO = MS.SERVICO WHERE MS.CHAVE_MVTO IN (:lote) ORDER BY MS.CHAVE_MVTO, MS.ITEM`, { lote }));

/** Parcelas: a receber das notas de cliente e a pagar das de fornecedor (como o desktop). */
function parcelasDasNotas(notas) {
	const fin = b.FIN();
	const consulta = (tabela, tipo) => (lote) => b.consultar(`SELECT r.CHAVE_MVTO AS nota, r.PARCELA AS parcela, TRIM(r.DOCUMENTO) AS documento, r.${tipo} AS tipo,
		TRIM(tp.NOME) AS tipo_nome, ${DATA('r.VENCIMENTO')} AS vencimento, r.VALOR AS valor, r.VALOR_PAGO AS pago,
		IF(r.DATA_PGTO > '1900-01-01', ${DATA('r.DATA_PGTO')}, NULL) AS pagamento, IF(r.AGRUP_DESTINO > 0, 1, 0) AS agrupada
		FROM ${fin}.${tabela} r LEFT JOIN ${fin}.tip_rece tp ON tp.CODIGO = r.${tipo} AND tp.FILIAL = r.FILIAL
		WHERE r.CHAVE_MVTO IN (:lote) ORDER BY r.CHAVE_MVTO, r.PARCELA`, { lote });
	const clientes = notas.filter((n) => n.cli_for === 'C').map((n) => n.id);
	const fornecedores = notas.filter((n) => n.cli_for !== 'C').map((n) => n.id);
	return Promise.all([
		clientes.length ? porLotes(clientes, consulta('ct_receb', 'TIPO_RECEBIMENTO')) : [],
		fornecedores.length ? porLotes(fornecedores, consulta('ct_pagar', 'TIPO_PAGAMENTO')) : [],
	]).then(([r, p]) => [...r, ...p]);
}

const vendedoresDasNotas = (ids) => porLotes(ids, (lote) => b.consultar(`SELECT VN.COD_NF AS nota, VN.SEQ AS seq, VN.VENDEDOR AS vendedor, TRIM(V.NOME) AS nome,
	VN.BASE_PROD AS base_prod, VN.COMIS_PROD AS comis_prod, VN.BASE_SERV AS base_serv, VN.COMIS_SERV AS comis_serv
	FROM ${b.PRI()}.vend_nf VN LEFT JOIN ${b.PUB()}.cad_vend V ON V.CODIGO = VN.VENDEDOR WHERE VN.COD_NF IN (:lote) ORDER BY VN.COD_NF, VN.SEQ`, { lote }));

const NUMEROS_DETALHE = ['quantidade', 'unitario', 'total', 'aliq_icms', 'inci_icms', 'ipi', 'cofins', 'pis', 'valor', 'pago', 'base_prod', 'comis_prod', 'base_serv', 'comis_serv'];
function limparDetalhe(l) {
	const d = { ...l };
	delete d.nota;
	for (const k of NUMEROS_DETALHE) if (d[k] !== undefined) d[k] = k === 'quantidade' || k === 'unitario' ? Math.round(numero(d[k]) * 10000) / 10000 : r2(d[k]);
	if (d.agrupada !== undefined) d.agrupada = numero(d.agrupada) === 1;
	if (d.base_prod !== undefined) {
		d.perc_prod = d.base_prod > 0 ? r2((d.comis_prod / d.base_prod) * 100) : 0;
		d.perc_serv = d.base_serv > 0 ? r2((d.comis_serv / d.base_serv) * 100) : 0;
		d.comissao = r2(d.comis_prod + d.comis_serv);
	}
	return d;
}

/** Textos dos filtros escolhidos (para a descrição no cabeçalho). */
async function nomesDosFiltros(f) {
	const um = async (sql, p) => ((await b.consultar(sql, p))[0] || {}).n;
	const nomes = {};
	const pri = b.PRI();
	const pub = b.PUB();
	if (f.empresa) nomes.empresa = await um(`SELECT CONCAT(LPAD(FILIAL, 3, '0'), ' - ', TRIM(COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), RAZAO_SOCIAL))) n FROM ${pri}.empresas WHERE FILIAL = :c`, { c: f.empresa });
	if (f.plano) nomes.plano = await um(`SELECT CONCAT(CODIGO, ' - ', TRIM(NOME)) n FROM ${pri}.plano_financeiro WHERE CODIGO = :c`, { c: f.plano });
	if (f.centro_custo) nomes.centro_custo = await um(`SELECT CONCAT(CODIGO, ' - ', TRIM(NOME)) n FROM ${pri}.centro_custo WHERE CODIGO = :c`, { c: f.centro_custo }).catch(() => undefined);
	if (f.vendedor) nomes.vendedor = await um(`SELECT CONCAT(CODIGO, ' - ', TRIM(NOME)) n FROM ${pub}.cad_vend WHERE CODIGO = :c`, { c: f.vendedor });
	if (f.clifor) {
		nomes.clifor = await um(f.cli_for === 'C' ? `SELECT CONCAT(CODIGO, ' - ', TRIM(NOME)) n FROM ${pub}.cad_clie WHERE CODIGO = :c`
			: `SELECT CONCAT(CODIGO, ' - ', TRIM(RAZAO_SOCIAL)) n FROM ${pub}.cad_forn WHERE CODIGO = :c`, { c: f.clifor });
	}
	if (f.projeto) nomes.projeto = await um(`SELECT CONCAT(ID_PROJETO, ' - ', TRIM(DESCRICAO)) n FROM ${pub}.projeto WHERE ID_PROJETO = :c`, { c: f.projeto });
	if (f.atividade) nomes.atividade = await um(`SELECT CONCAT(ID_ATIVIDADE, ' - ', TRIM(DESCRICAO)) n FROM ${pub}.projeto_atividades WHERE ID_ATIVIDADE = :a AND LIG_ID_PROJETO = :p`, { a: f.atividade, p: f.projeto });
	if (f.grupo) nomes.grupo = await um(`SELECT CONCAT(CODIGO, ' - ', TRIM(NOME)) n FROM ${pub}.cad_pgru WHERE CODIGO = :c`, { c: f.grupo });
	if (f.subgrupo) nomes.subgrupo = await um(`SELECT CONCAT(CODIGO, ' - ', TRIM(DESCRICAO)) n FROM ${pub}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :c`, { g: f.grupo, c: f.subgrupo });
	if (f.marca) nomes.marca = await um(`SELECT CONCAT(CODIGO, ' - ', TRIM(DESCRICAO)) n FROM ${pub}.cad_pmar WHERE CODIGO = :c`, { c: f.marca });
	return nomes;
}

/**
 * Relatório (o Imprimir do desktop): as notas na ordem escolhida, separadas pelo grupo, com os detalhes pedidos e os
 * totais. { linhas, grupos, geral, descricao, limitado, total, opcoes }.
 */
async function relatorio(q = {}, ctx = {}) {
	const { f, c } = filtrosDe(q, ctx);
	const limite = f.detalhes.some((d) => d !== 'impostos') ? t.LIMITES.relatorio_detalhes : t.LIMITES.relatorio;
	const consulta = consultaCompleta(f, c, { sinal: true, custos: f.custos, parcelas: f.divergencia, projeto: f.agrupar === 'projeto' });
	const [cont] = await b.consultar(`SELECT COUNT(*) AS n FROM (${consultaNotas(f, c, { cfop: false }).sql}) x`, consulta.params);
	const linhas = (await b.consultar(`${consulta.sql} ORDER BY ${regras.ordemSql(f)} LIMIT ${limite}`, consulta.params)).map(linhaNota);
	const ids = linhas.map((l) => l.id);
	const detalhes = new Set(f.detalhes);
	const [produtos, servicos, parcelas, vendedores, nomes] = await Promise.all([
		detalhes.has('produtos') && ids.length ? produtosDasNotas(ids, f) : [],
		detalhes.has('servicos') && ids.length ? servicosDasNotas(ids) : [],
		detalhes.has('parcelas') && ids.length ? parcelasDasNotas(linhas) : [],
		detalhes.has('vendedores') && ids.length ? vendedoresDasNotas(ids) : [],
		nomesDosFiltros(f),
	]);
	const mapas = { produtos: agrupado(produtos), servicos: agrupado(servicos), parcelas: agrupado(parcelas), vendedores: agrupado(vendedores) };
	// det_produtos, det_servicos, det_parcelas e det_vendedores (produtos, servicos e parcelas já são valores da nota)
	for (const l of linhas) {
		for (const [k, m] of Object.entries(mapas)) if (detalhes.has(k)) l[`det_${k}`] = (m.get(l.id) || []).map(limparDetalhe);
	}
	const { grupos, geral } = regras.totalizar(linhas, f.agrupar);
	const total = numero(cont.n);
	return { linhas, grupos, geral, descricao: regras.descricaoFiltros(f, nomes), limitado: total > linhas.length, total, opcoes: f };
}

// ---------------------------------------------------------------- planilhas

/** Formas de recebimento/pagamento das parcelas de cada nota (coluna "Tipo recebimento" da planilha geral). */
async function formasDasNotas(notas) {
	const fin = b.FIN();
	const consulta = (tabela, tipo) => (lote) => b.consultar(`SELECT r.CHAVE_MVTO AS nota, GROUP_CONCAT(DISTINCT TRIM(tp.NOME) ORDER BY tp.NOME SEPARATOR ', ') AS nomes
		FROM ${fin}.${tabela} r JOIN ${fin}.tip_rece tp ON tp.CODIGO = r.${tipo} AND tp.FILIAL = r.FILIAL WHERE r.CHAVE_MVTO IN (:lote) GROUP BY r.CHAVE_MVTO`, { lote });
	const saidas = notas.filter((n) => n.ent_sai === 'S').map((n) => n.id);
	const entradas = notas.filter((n) => n.ent_sai !== 'S').map((n) => n.id);
	const [r, p] = await Promise.all([
		saidas.length ? porLotes(saidas, consulta('ct_receb', 'TIPO_RECEBIMENTO')) : [],
		entradas.length ? porLotes(entradas, consulta('ct_pagar', 'TIPO_PAGAMENTO')) : [],
	]);
	return new Map([...r, ...p].map((l) => [numero(l.nota), l.nomes || '']));
}

/** Notas (planilha geral e de transportadoras). */
async function planilhaNotas(f, c, tipo) {
	const consulta = consultaNotas(f, c, { setor: tipo === 'geral' });
	const linhas = (await b.consultar(`SELECT x.* FROM (${consulta.sql}) x ORDER BY ${regras.ordemSql({ ...f, agrupar: '' })} LIMIT ${t.LIMITES.planilha + 1}`, consulta.params)).map(linhaNota);
	if (tipo === 'geral') {
		const formas = await formasDasNotas(linhas.slice(0, t.LIMITES.planilha));
		linhas.forEach((l) => { l.formas = formas.get(l.id) || ''; });
	}
	return linhas;
}

/** Totais por transação (ou plano financeiro), cliente e mês; entradas negativas, como a planilha do desktop. */
async function planilhaAgrupada(f, c, por) {
	const interna = consultaNotas(f, c);
	const data = f.data === 'saida' ? 'x.saida' : 'x.emissao';
	const [chave, nome] = por === 'plano' ? ['x.plano', "COALESCE(NULLIF(x.plano_nome, ''), 'Sem plano financeiro')"] : ['x.filial, x.transacao', 'x.transacao_nome'];
	const linhas = await b.consultar(`SELECT ${nome} AS grupo, x.cli_for, x.clifor, MAX(x.clifor_nome) AS clifor_nome, LEFT(${data}, 7) AS mes,
		SUM(IF(x.ent_sai = 'E', -x.total, x.total)) AS total, COUNT(*) AS notas
		FROM (${interna.sql}) x GROUP BY ${chave}, x.cli_for, x.clifor, LEFT(${data}, 7) ORDER BY grupo, clifor_nome, mes LIMIT ${t.LIMITES.planilha + 1}`, interna.params);
	return linhas.map((l) => ({ grupo: l.grupo || '', cli_for: l.cli_for, clifor: numero(l.clifor), clifor_nome: l.clifor_nome || '', mes: l.mes || '', total: r2(l.total), notas: numero(l.notas) }));
}

/** Itens das notas (faturamentos por produto), com os filtros de grupo, subgrupo e marca. */
async function planilhaProdutos(f, c) {
	const interna = consultaNotas(f, c, { projeto: true });
	const prod = regras.condicoesProduto(f);
	const linhas = await b.consultar(`SELECT x.id, x.serie_nome, x.numero, x.emissao, x.saida, x.cli_for, x.clifor, x.clifor_nome, x.projeto, TRIM(PP.DESCRICAO) AS projeto_nome,
		MP.ITEM AS item, MP.PRODUTO AS produto, TRIM(CP.DESCRICAO) AS descricao, TRIM(MP.UNIDADE) AS unidade,
		MP.QUANTIDADE / IF(MP.FATOR_QTDE > 0, MP.FATOR_QTDE, 1) AS quantidade, MP.VALOR_UNITARIO * IF(MP.FATOR_QTDE > 0, MP.FATOR_QTDE, 1) AS unitario,
		MP.TOTAL AS total, MP.TOTAL - MP.VALOR_DESCONTO AS total_desconto, MP.CUSTO_MEDIO * IF(MP.FATOR_QTDE > 0, MP.FATOR_QTDE, 1) AS custo_medio,
		MP.CUSTO_MEDIO * MP.QUANTIDADE AS custo_total
		FROM (${interna.sql}) x
		JOIN ${b.PRI()}.mvto_produtos MP ON MP.CHAVE_MVTO = x.id AND MP.TIPO = 'F'${regras.statusItens(f)}
		LEFT JOIN ${b.PUB()}.cad_prod CP ON CP.CODIGO = MP.PRODUTO
		LEFT JOIN ${b.PUB()}.projeto PP ON PP.ID_PROJETO = x.projeto
		WHERE 1 = 1${prod.sql}
		ORDER BY ${regras.ordemSql({ ...f, agrupar: '' })}, MP.ITEM LIMIT ${t.LIMITES.planilha_produtos + 1}`, { ...interna.params, ...prod.params });
	return linhas.map((l) => ({
		id: numero(l.id), serie_nome: l.serie_nome || '', numero: numero(l.numero), emissao: l.emissao, saida: l.saida, cli_for: l.cli_for, clifor: numero(l.clifor),
		clifor_nome: l.clifor_nome || '', projeto: numero(l.projeto), projeto_nome: l.projeto_nome || '', item: numero(l.item), produto: numero(l.produto),
		descricao: l.descricao || '', unidade: l.unidade || '', quantidade: Math.round(numero(l.quantidade) * 10000) / 10000, unitario: Math.round(numero(l.unitario) * 10000) / 10000,
		total: r2(l.total), total_desconto: r2(l.total_desconto), custo_medio: Math.round(numero(l.custo_medio) * 10000) / 10000, custo_total: r2(l.custo_total),
	}));
}

/** Itens somados por transação, cliente, categoria, produto e mês (faturamentos por transação, produto e categoria). */
async function planilhaCategorias(f, c) {
	const interna = consultaNotas(f, c);
	const prod = regras.condicoesProduto(f);
	const data = f.data === 'saida' ? 'x.saida' : 'x.emissao';
	const linhas = await b.consultar(`SELECT MAX(x.transacao_nome) AS transacao_nome, x.cli_for, x.clifor, MAX(x.clifor_nome) AS clifor_nome, CP.CATEGORIA AS categoria,
		MAX(TRIM(CT.DESCRICAO)) AS categoria_nome, MP.PRODUTO AS produto, MAX(TRIM(CP.DESCRICAO)) AS descricao, LEFT(${data}, 7) AS mes,
		SUM(MP.QUANTIDADE / IF(MP.FATOR_QTDE > 0, MP.FATOR_QTDE, 1)) AS quantidade, SUM(MP.TOTAL) AS total, SUM(MP.TOTAL - MP.VALOR_DESCONTO) AS total_desconto
		FROM (${interna.sql}) x
		JOIN ${b.PRI()}.mvto_produtos MP ON MP.CHAVE_MVTO = x.id AND MP.TIPO = 'F'${regras.statusItens(f)}
		LEFT JOIN ${b.PUB()}.cad_prod CP ON CP.CODIGO = MP.PRODUTO
		LEFT JOIN ${b.PUB()}.cad_categ CT ON CT.CODIGO = CP.CATEGORIA
		WHERE 1 = 1${prod.sql}
		GROUP BY x.filial, x.transacao, x.cli_for, x.clifor, CP.CATEGORIA, MP.PRODUTO, LEFT(${data}, 7)
		ORDER BY transacao_nome, clifor_nome, categoria_nome, descricao, mes LIMIT ${t.LIMITES.planilha + 1}`, { ...interna.params, ...prod.params });
	return linhas.map((l) => ({
		transacao_nome: l.transacao_nome || '', cli_for: l.cli_for, clifor: numero(l.clifor), clifor_nome: l.clifor_nome || '', categoria: numero(l.categoria),
		categoria_nome: l.categoria_nome || '', produto: numero(l.produto), descricao: l.descricao || '', mes: l.mes || '',
		quantidade: Math.round(numero(l.quantidade) * 10000) / 10000, total: r2(l.total), total_desconto: r2(l.total_desconto),
	}));
}

/** Linhas de uma planilha do desktop: { tipo, titulo, linhas, limitado, descricao, opcoes }. */
async function planilha(tipo, q = {}, ctx = {}) {
	if (!t.PLANILHAS[tipo]) throw regras.erro(404, 'Planilha não encontrada.');
	const { f, c } = filtrosDe(q, ctx);
	let linhas;
	let limite = t.LIMITES.planilha;
	if (tipo === 'geral' || tipo === 'transportadora') linhas = await planilhaNotas(f, c, tipo);
	else if (tipo === 'transacao' || tipo === 'plano') linhas = await planilhaAgrupada(f, c, tipo);
	else if (tipo === 'produtos') { linhas = await planilhaProdutos(f, c); limite = t.LIMITES.planilha_produtos; } else linhas = await planilhaCategorias(f, c);
	const limitado = linhas.length > limite;
	return { tipo, titulo: t.PLANILHAS[tipo], linhas: linhas.slice(0, limite), limitado, descricao: regras.descricaoFiltros(f, await nomesDosFiltros(f)), opcoes: f };
}

module.exports = { estrutura, opcoes, subgrupos, listar, relatorio, planilha, consultaNotas, consultaCompleta, linhaNota };
