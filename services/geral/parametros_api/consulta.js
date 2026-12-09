const b = require('./banco');
const c = require('./catalogo');
const regras = require('./regras');

/*
 * Leituras dos Parâmetros da API: listagem (TFrmConsultaParametroAPISAX: busca por código, descrição ou token),
 * um parâmetro completo para o formulário e as opções da tela (empresas e, por empresa, transações/séries/setores do
 * faturamento de pedido de compra, como os combos do desktop).
 */

const LIMITE_PAGINA = 100;

/** Listagem. O token sai mascarado (o completo só no formulário). */
async function listar(q = {}) {
	const textoBusca = String(q.texto || '').trim();
	const where = [];
	const rep = {};
	if (textoBusca) {
		where.push("(CAST(ID AS CHAR) = :exato OR DESCRICAO LIKE :parte OR TOKEN = :exato OR USERNAME LIKE :parte)");
		Object.assign(rep, { exato: textoBusca, parte: `%${textoBusca}%` });
	}
	if (q.ativo === 'S' || q.ativo === 'N') {
		where.push("IFNULL(ATIVO, 'S') = :ativo");
		rep.ativo = q.ativo;
	}
	const filtro = where.length ? `WHERE ${where.join(' AND ')}` : '';
	const limit = Math.min(Math.max(Number(q.limit) || 25, 1), LIMITE_PAGINA);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const [[{ total }], linhas] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS total FROM ${b.PRI()}.parametro_api_sax ${filtro}`, rep),
		b.consultar(`SELECT ID, DESCRICAO, TOKEN, USERNAME, ATIVO, FILA_ATIVA FROM ${b.PRI()}.parametro_api_sax ${filtro}
			ORDER BY ID LIMIT ${limit} OFFSET ${offset}`, rep),
	]);
	return {
		total: Number(total) || 0,
		data: linhas.map((r) => ({
			id: r.ID, descricao: r.DESCRICAO || '', token: regras.mascararToken(r.TOKEN), usuario: r.USERNAME || '',
			ativo: regras.sn(r.ATIVO ?? 'S'), fila_ativa: regras.sn(r.FILA_ATIVA), fila_integracao: r.ID === 1,
		})),
	};
}

/** Nomes dos códigos de uma lista ({ codigo, nome, existe }), na ordem gravada. */
async function comNomes(lista, codigos, t) {
	if (!codigos.length) return [];
	const def = c.LISTAS[lista];
	const linhas = await b.consultar(`SELECT ${def.codigo} AS codigo, ${def.nome} AS nome FROM ${b.banco(def.banco)}.${def.origem}
		WHERE ${def.codigo} IN (:codigos)`, { codigos }, t);
	const nomes = new Map(linhas.map((l) => [Number(l.codigo), l.nome]));
	return codigos.map((codigo) => ({ codigo, nome: nomes.get(codigo) || '', existe: nomes.has(codigo) }));
}

/** Códigos gravados nas listas filhas. */
async function codigosDasListas(id, t) {
	const pares = await Promise.all(Object.entries(c.LISTAS).map(async ([nome, def]) => {
		const linhas = await b.consultar(`SELECT ${def.coluna} AS codigo FROM ${b.PRI()}.${def.tabela} WHERE PARAMETRO_API_SAX_ID = :id ORDER BY ID`, { id }, t);
		return [nome, [...new Set(linhas.map((l) => Number(l.codigo)).filter(Boolean))]];
	}));
	return Object.fromEntries(pares);
}

const FATURAMENTO_SQL = () => `SELECT F.EMPRESA_ID AS empresa, F.TRANSACAO_ID AS transacao, F.SERIE_ID AS serie, F.PLANO_FINANCEIRO_ID AS plano,
	F.SETOR_ID AS setor, F.FATURAR_PEDIDO_VENDA AS faturar_venda, F.TRANSACAO_VENDA_ID AS transacao_venda, F.SERIE_VENDA_ID AS serie_venda,
	F.PLANO_FINANCEIRO_VENDA_ID AS plano_venda, F.SETOR_VENDA_ID AS setor_venda,
	TRIM(TC.NOME) AS transacao_nome, TRIM(SC.NOME) AS serie_nome, TRIM(PC.NOME) AS plano_nome, TRIM(STC.NOME) AS setor_nome,
	TRIM(TV.NOME) AS transacao_venda_nome, TRIM(SV.NOME) AS serie_venda_nome, TRIM(PV.NOME) AS plano_venda_nome, TRIM(STV.NOME) AS setor_venda_nome
	FROM ${b.PRI()}.parametro_api_sax_pedido_compra F
	LEFT JOIN ${b.PRI()}.transacoes TC ON TC.FILIAL = F.EMPRESA_ID AND TC.CODIGO = F.TRANSACAO_ID
	LEFT JOIN ${b.PRI()}.series SC ON SC.FILIAL = F.EMPRESA_ID AND SC.CODIGO = F.SERIE_ID
	LEFT JOIN ${b.PRI()}.plano_financeiro PC ON PC.CODIGO = F.PLANO_FINANCEIRO_ID
	LEFT JOIN ${b.PRI()}.setores STC ON STC.CODIGO = F.SETOR_ID
	LEFT JOIN ${b.PRI()}.transacoes TV ON TV.FILIAL = F.EMPRESA_ID AND TV.CODIGO = F.TRANSACAO_VENDA_ID
	LEFT JOIN ${b.PRI()}.series SV ON SV.FILIAL = F.EMPRESA_ID AND SV.CODIGO = F.SERIE_VENDA_ID
	LEFT JOIN ${b.PRI()}.plano_financeiro PV ON PV.CODIGO = F.PLANO_FINANCEIRO_VENDA_ID
	LEFT JOIN ${b.PRI()}.setores STV ON STV.CODIGO = F.SETOR_VENDA_ID
	WHERE F.PARAMETRO_API_SAX_ID = :id ORDER BY F.ID`;

/** Um parâmetro completo (token inteiro, sem a senha), ou null. travar: SELECT ... FOR UPDATE. */
async function ler(id, { t = null, travar = false, nomes = true } = {}) {
	const [r] = await b.consultar(`SELECT * FROM ${b.PRI()}.parametro_api_sax WHERE ID = :id${travar ? ' FOR UPDATE' : ''}`, { id }, t);
	if (!r) return null;
	const dados = regras.deColunas(r);
	const listas = await codigosDasListas(id, t);
	const faturamento = (await b.consultar(FATURAMENTO_SQL(), { id }, t)).map((f) => ({ ...f, faturar_venda: f.faturar_venda === 'S' }));
	dados.listas = listas;
	dados.faturamento = faturamento;
	dados.fila_integracao = id === 1;
	if (nomes) {
		dados.itens = Object.fromEntries(await Promise.all(Object.keys(c.LISTAS).map(async (l) => [l, await comNomes(l, listas[l], t)])));
		const empresas = await comNomes('empresas', [...new Set(faturamento.map((f) => f.empresa))], t);
		for (const f of faturamento) f.empresa_nome = (empresas.find((e) => e.codigo === f.empresa) || {}).nome || '';
	}
	return dados;
}

/** Catálogo da tela e as empresas (para a lista de empresas e o faturamento). */
async function opcoes() {
	const def = c.LISTAS.empresas;
	const empresas = await b.consultar(`SELECT ${def.codigo} AS codigo, ${def.nome} AS nome FROM ${b.PRI()}.${def.origem} ORDER BY ${def.codigo}`);
	return {
		recursos: c.RECURSOS, metodos: c.METODOS, situacoes: c.SITUACOES, identificacoes: c.IDENTIFICACOES,
		pedido_fila: c.PEDIDO_FILA, produto_fila: c.PRODUTO_FILA, limites: c.LIMITES,
		listas: Object.fromEntries(Object.entries(c.LISTAS).map(([k, l]) => [k, { rotulo: l.rotulo, todos: !!l.todos }])),
		empresas,
	};
}

/** Séries de uma transação (SERIE1..5), como cmbTransacaoChange do desktop. */
const seriesDa = (t) => [t.SERIE1, t.SERIE2, t.SERIE3, t.SERIE4, t.SERIE5].map(Number).filter((n) => n > 0);

/**
 * Opções do faturamento de pedido de compra de uma empresa: transações de compra (entrada, tipo C) e de venda (saída,
 * tipo V) ativas, cada uma com as suas séries (sem as de numeração automática 2), o plano padrão (operacional e ativo)
 * e o setor padrão, e os setores ativos da empresa.
 */
async function opcoesFaturamento(empresa, t = null) {
	const [transacoes, series, setores] = await Promise.all([
		b.consultar(`SELECT T.CODIGO, TRIM(T.NOME) AS NOME, T.ENT_SAI, T.TIPO, T.SETOR, T.SERIE1, T.SERIE2, T.SERIE3, T.SERIE4, T.SERIE5,
			P.CODIGO AS PLANO, TRIM(P.NOME) AS PLANO_NOME
			FROM ${b.PRI()}.transacoes T
			LEFT JOIN ${b.PRI()}.plano_financeiro P ON P.CODIGO = T.CENTRO_CUSTO AND P.TIPO = 'O' AND IFNULL(P.ATIVO, 'S') <> 'N'
			WHERE T.FILIAL = :empresa AND IFNULL(T.ATIVA, 'S') <> 'N'
			AND ((T.ENT_SAI = 'E' AND T.TIPO = 'C') OR (T.ENT_SAI = 'S' AND T.TIPO = 'V')) ORDER BY T.NOME`, { empresa }, t),
		b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PRI()}.series WHERE FILIAL = :empresa
			AND (TIPO_IMPR IN ('N', 'PE', 'CF', 'DN', 'DS', 'DT') OR TIPO_IMPR IS NULL) AND IFNULL(NUM_AUTO, 0) <> 2 ORDER BY NOME`, { empresa }, t),
		b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PRI()}.setores WHERE FILIAL = :empresa AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY NOME`, { empresa }, t),
	]);
	const porCodigo = new Map(series.map((s) => [Number(s.codigo), s]));
	const montar = (tr) => ({
		codigo: tr.CODIGO, nome: tr.NOME, plano: Number(tr.PLANO) || 0, plano_nome: tr.PLANO_NOME || '', setor: Number(tr.SETOR) || 0,
		series: seriesDa(tr).filter((s) => porCodigo.has(s)).map((s) => porCodigo.get(s)),
	});
	return {
		compra: transacoes.filter((tr) => tr.ENT_SAI === 'E').map(montar),
		venda: transacoes.filter((tr) => tr.ENT_SAI === 'S').map(montar),
		setores,
	};
}

module.exports = { listar, ler, opcoes, opcoesFaturamento, comNomes, LIMITE_PAGINA };
