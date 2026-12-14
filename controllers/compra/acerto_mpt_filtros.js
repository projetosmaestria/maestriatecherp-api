const { catalogoPublico } = require('../../utils/filtro_avancado');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');

/*
 * Filtro avançado e colunas da grid de Compras > Estoque > Acertos MPT (controllers/compra/acerto_mpt.js).
 * A listagem é SQL direto sobre principal.mvto_saldos ("m": movimentos de mercadoria em poder de terceiros, de notas ou
 * de acertos manuais com CHAVE_MVTO 0), com o cliente (publico.cad_clie, "cli") ou o fornecedor (publico.cad_forn,
 * "frn"), o produto (publico.cad_prod, "p"), o responsável (publico.cad_vend, "v"), a nota (principal.cad_nf, "nf") e
 * a sua transação ("tr"), e os estornos ("est": acertos com histórico "Estorno do acerto N: ...", N = CODIGO).
 * A quantidade gravada fica na unidade base (QUANTIDADE / FATOR_QTDE dá a unidade do movimento, como AcertosSaldos.pas).
 * Mantenha CAMPOS e COLUNAS alinhados.
 */

// Cadastros > Colaboradores > Configurar Permissões > 009 - Cadastro de produtos > Visualizar custos
const PERMISSAO_CUSTOS = '009.11';
const PERMISSAO_CONSULTAR = '324.01';
// Venda e Faturamento > Estoque > 325 - Movimentação de saldo/R.M.A. (relatório do desktop, RelAcertosSaldos.pas):
// 01 Acessar (abre a tela, como a 324.01), 02 Exibir custo médio (como a 009.11) e 03 Exibir valor unitário
const PERMISSAO_RELATORIO = '325.01';
const PERMISSAO_CUSTO_RELATORIO = '325.02';
const PERMISSAO_UNITARIO = '325.03';

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

// Prefixo do histórico do estorno ("Estorno do acerto 123: motivo"): o número é o CODIGO do acerto estornado
const PREFIXO_ESTORNO = 'Estorno do acerto ';
const NUMERO_ESTORNADO = (m = 'm') => `NULLIF(CAST(IF(${m}.CHAVE_MVTO = 0 AND ${m}.HISTORICO LIKE '${PREFIXO_ESTORNO}%', SUBSTRING_INDEX(SUBSTRING(${m}.HISTORICO, ${PREFIXO_ESTORNO.length + 1}), ':', 1), '0') AS UNSIGNED), 0)`;

const SQL = {
	QTD_DOC: '(m.QUANTIDADE / IFNULL(NULLIF(m.FATOR_QTDE, 0), 1))',
	DATA: "DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d')",
	ORIGEM: "IF(m.CHAVE_MVTO = 0, 'acerto', 'nota')",
	ESTORNO_DE: NUMERO_ESTORNADO('m'),
	SITUACAO: `IF(m.CHAVE_MVTO <> 0, 'nota', IF(est.por IS NOT NULL, 'estornado', IF(${NUMERO_ESTORNADO('m')} IS NOT NULL, 'estorno', 'normal')))`,
	// CONVERT: as colunas são latin1 e o texto fixo tem acento (o MySQL recusa misturar sem converter)
	TERCEIRO: "COALESCE(CONVERT(NULLIF(TRIM(IF(m.CLI_FOR = 'C', cli.NOME, COALESCE(NULLIF(TRIM(frn.NOME_FANTASIA), ''), frn.RAZAO_SOCIAL))), '') USING utf8mb4), CONCAT(IF(m.CLI_FOR = 'C', 'Cliente ', 'Fornecedor '), m.COD_CLI_FOR))",
	TERCEIRO_DOC: "NULLIF(TRIM(IF(m.CLI_FOR = 'C', cli.CPF, frn.CNPJ)), '')",
	RESPONSAVEL: "COALESCE(CONVERT(NULLIF(TRIM(v.APELIDO), '') USING utf8mb4), CONVERT(NULLIF(TRIM(v.NOME), '') USING utf8mb4), IF(m.RESPONSAVEL > 0, CONCAT('Usuário ', m.RESPONSAVEL), NULL))",
	TRANSACAO: "IF(m.CHAVE_MVTO = 0, NULL, CONCAT(nf.TRANSACAO, ' - ', IFNULL(TRIM(tr.NOME), '')))",
	GRUPO: () => `(SELECT TRIM(g.NOME) FROM ${PUB()}.cad_pgru g WHERE g.CODIGO = p.GRUPO)`,
	MARCA: () => `(SELECT TRIM(mm.DESCRICAO) FROM ${PUB()}.cad_pmar mm WHERE mm.CODIGO = p.MARCA AND p.MARCA <> 0)`,
	CATEGORIA: () => `(SELECT TRIM(ct.DESCRICAO) FROM ${PUB()}.cad_categ ct WHERE ct.CODIGO = p.CATEGORIA AND p.CATEGORIA <> 0)`,
	SERIE: () => `(SELECT TRIM(se.NOME) FROM ${PRI()}.series se WHERE se.CODIGO = nf.SERIE AND m.CHAVE_MVTO <> 0)`,
	// Sub-região: só clientes têm (publico.clientes_subregiao); o desktop filtrava pela tabela de clientes sem conferir o tipo
	SUBREGIOES: () => `IF(m.CLI_FOR = 'C', (SELECT GROUP_CONCAT(DISTINCT TRIM(sr.NOME) ORDER BY sr.NOME SEPARATOR ', ') FROM ${PUB()}.clientes_subregiao cs
		JOIN ${PUB()}.subregioes sr ON sr.CODIGO = cs.SUBREGIAO WHERE cs.CLIENTE = m.COD_CLI_FOR), NULL)`,
	TEM_SUBREGIAO: (lista) => `(m.CLI_FOR = 'C' AND EXISTS (SELECT 1 FROM ${PUB()}.clientes_subregiao cs WHERE cs.CLIENTE = m.COD_CLI_FOR${lista ? ` AND cs.SUBREGIAO IN (${lista})` : ''}))`,
	// Ramo de atividade: o do fornecedor (cad_forn.ATIVIDADE) ou os do cliente (publico.cli_ativ); o desktop olhava só o do fornecedor
	ATIVIDADES: () => `IF(m.CLI_FOR = 'F', (SELECT TRIM(a.NOME) FROM ${PUB()}.cad_ativ a WHERE a.CODIGO = frn.ATIVIDADE AND frn.ATIVIDADE > 0),
		(SELECT GROUP_CONCAT(DISTINCT TRIM(a.NOME) ORDER BY a.NOME SEPARATOR ', ') FROM ${PUB()}.cli_ativ ca JOIN ${PUB()}.cad_ativ a ON a.CODIGO = ca.ATIVIDADE WHERE ca.CLIENTE = m.COD_CLI_FOR))`,
	TEM_ATIVIDADE: (lista) => `((m.CLI_FOR = 'F' AND ${lista ? `frn.ATIVIDADE IN (${lista})` : 'frn.ATIVIDADE > 0'})
		OR (m.CLI_FOR = 'C' AND EXISTS (SELECT 1 FROM ${PUB()}.cli_ativ ca WHERE ca.CLIENTE = m.COD_CLI_FOR${lista ? ` AND ca.ATIVIDADE IN (${lista})` : ''})))`,
	// Lotes/séries do movimento de nota (principal.mvto_lotes_series, TIPO F, mesmo ITEM e o lote do mesmo produto, como o
	// relatório do desktop): "série/lote: quantidade", com "(inativo)" no lote inativo. Acertos manuais não têm lote.
	LOTES: () => `IF(m.CHAVE_MVTO = 0, NULL, (SELECT GROUP_CONCAT(CONCAT(COALESCE(NULLIF(CONCAT_WS('/', NULLIF(TRIM(ls.SERIE), ''), NULLIF(TRIM(ls.LOTE), '')), ''), CONCAT('#', mls.LOTE_SERIE)),
			IF(ls.ATIVO = 'N', ' (inativo)', ''), ': ', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(mls.QUANTIDADE AS CHAR)))) ORDER BY mls.LOTE_SERIE SEPARATOR ', ')
		FROM ${PRI()}.mvto_lotes_series mls JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = mls.LOTE_SERIE
		WHERE ls.PRODUTO = m.PRODUTO AND mls.CHAVE_MVTO = m.CHAVE_MVTO AND mls.ITEM = m.ITEM AND mls.TIPO = 'F'))`,
	TEM_LOTE: (lista) => `(m.CHAVE_MVTO <> 0 AND EXISTS (SELECT 1 FROM ${PRI()}.mvto_lotes_series mls JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = mls.LOTE_SERIE
		WHERE ls.PRODUTO = m.PRODUTO AND mls.CHAVE_MVTO = m.CHAVE_MVTO AND mls.ITEM = m.ITEM AND mls.TIPO = 'F'${lista ? ` AND IF(ls.ATIVO = 'N', 'N', 'S') IN (${lista})` : ''}))`,
};

const SITUACOES = { nota: 'Movimento de nota', normal: 'Acerto', estornado: 'Acerto estornado', estorno: 'Estorno de outro acerto' };
const ENT_SAI = { E: 'Entrada', S: 'Saída' };
const ORIGENS = { acerto: 'Acerto manual', nota: 'Nota' };
const SITUACOES_LOTE = { S: 'Ativo', N: 'Inativo' };

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		// Movimento
		codigo: { rotulo: 'Nº do movimento', grupo: 'Movimento', tipo: 'numero', sql: 'm.CODIGO' },
		data: { rotulo: 'Data do movimento', grupo: 'Movimento', tipo: 'data', sql: 'm.DATA_MVTO' },
		origem: { rotulo: 'Origem', grupo: 'Movimento', tipo: 'lista', valorTexto: true, sql: SQL.ORIGEM },
		ent_sai: { rotulo: 'Entrada ou saída', grupo: 'Movimento', tipo: 'lista', valorTexto: true, sql: 'm.ENT_SAI' },
		situacao: { rotulo: 'Situação', grupo: 'Movimento', tipo: 'lista', valorTexto: true, sql: SQL.SITUACAO, ajuda: 'Acerto estornado: já foi desfeito por outro acerto. Estorno: o acerto que desfez outro.' },
		responsavel: { rotulo: 'Responsável', grupo: 'Movimento', tipo: 'lista', sql: 'm.RESPONSAVEL' },
		historico: { rotulo: 'Histórico', grupo: 'Movimento', tipo: 'texto', sql: 'm.HISTORICO' },
		nota: { rotulo: 'Número da nota', grupo: 'Movimento', tipo: 'numero', sql: 'nf.NUMERO_NF' },
		transacao: { rotulo: 'Transação da nota', grupo: 'Movimento', tipo: 'lista', sql: 'nf.TRANSACAO' },
		serie: { rotulo: 'Série da nota', grupo: 'Movimento', tipo: 'lista', sql: 'nf.SERIE', ajuda: 'Empresa/série da nota. Acertos manuais não têm série.' },
		id_interna: { rotulo: 'Identificação interna da nota', grupo: 'Movimento', tipo: 'texto', sql: 'nf.ID_INTERNA' },
		empresa: { rotulo: 'Empresa da nota', grupo: 'Movimento', tipo: 'lista', sql: 'nf.FILIAL' },
		lote_serie: { rotulo: 'Lote/série', grupo: 'Movimento', tipo: 'texto', get sql() { return SQL.LOTES(); }, ajuda: 'Número do lote ou da série do movimento de nota (produtos que controlam lote/série).' },
		lote_situacao: {
			rotulo: 'Situação do lote/série', grupo: 'Movimento', tipo: 'lista', valorTexto: true, get sql() { return `IF(${SQL.TEM_LOTE()}, 'S', NULL)`; },
			emLista: (valores) => SQL.TEM_LOTE(valores), get semValor() { return `NOT ${SQL.TEM_LOTE()}`; },
			ajuda: 'Movimentos com algum lote/série ativo ou inativo (cadastro de lotes e séries).',
		},

		// Cliente ou fornecedor
		terceiro: { rotulo: 'Nome do cliente/fornecedor', grupo: 'Cliente ou fornecedor', tipo: 'texto', sql: SQL.TERCEIRO },
		cod_cli_for: { rotulo: 'Código do cliente/fornecedor', grupo: 'Cliente ou fornecedor', tipo: 'numero', sql: 'm.COD_CLI_FOR' },
		terceiro_doc: { rotulo: 'CPF/CNPJ do cliente/fornecedor', grupo: 'Cliente ou fornecedor', tipo: 'texto', sql: SQL.TERCEIRO_DOC },
		subregiao: {
			rotulo: 'Sub-região do cliente', grupo: 'Cliente ou fornecedor', tipo: 'lista', get sql() { return `(SELECT MIN(cs.SUBREGIAO) FROM ${PUB()}.clientes_subregiao cs WHERE cs.CLIENTE = m.COD_CLI_FOR AND m.CLI_FOR = 'C')`; },
			emLista: (valores) => SQL.TEM_SUBREGIAO(valores), get semValor() { return `NOT ${SQL.TEM_SUBREGIAO()}`; },
			ajuda: 'Só clientes têm sub-região: com este filtro, os fornecedores ficam de fora.',
		},
		atividade: {
			rotulo: 'Ramo de atividade', grupo: 'Cliente ou fornecedor', tipo: 'lista', busca: { endpoint: '/atividade/', titulo: 'Selecionar atividade (CNAE)' },
			get sql() { return `IF(m.CLI_FOR = 'F', NULLIF(frn.ATIVIDADE, 0), (SELECT MIN(ca.ATIVIDADE) FROM ${PUB()}.cli_ativ ca WHERE ca.CLIENTE = m.COD_CLI_FOR))`; },
			emLista: (valores) => SQL.TEM_ATIVIDADE(valores), get semValor() { return `NOT ${SQL.TEM_ATIVIDADE()}`; },
			ajuda: 'Atividade (CNAE) do fornecedor ou qualquer uma das atividades do cliente.',
		},

		// Quantidade e custo
		quantidade: { rotulo: 'Quantidade (unidade do movimento)', grupo: 'Quantidade e custo', tipo: 'numero', sql: SQL.QTD_DOC },
		quantidade_base: { rotulo: 'Quantidade na unidade base', grupo: 'Quantidade e custo', tipo: 'numero', sql: 'm.QUANTIDADE' },
		unidade: { rotulo: 'Unidade', grupo: 'Quantidade e custo', tipo: 'texto', sql: 'm.UNIDADE' },
		valor_unitario: { rotulo: 'Valor unitário da nota', grupo: 'Quantidade e custo', tipo: 'numero', unidade: 'R$', sql: 'm.VALOR_UNITARIO', permissao: PERMISSAO_UNITARIO, ajuda: 'Valor unitário gravado no movimento, por unidade base.' },
		custo_medio: { rotulo: 'Custo médio gravado', grupo: 'Quantidade e custo', tipo: 'numero', unidade: 'R$', sql: 'm.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS, ajuda: 'Custo médio do produto no momento do movimento, por unidade base.' },
		valor_medio: { rotulo: 'Valor pelo custo médio', grupo: 'Quantidade e custo', tipo: 'numero', unidade: 'R$', sql: '(m.CUSTO_MEDIO * m.QUANTIDADE)', permissao: PERMISSAO_CUSTOS },

		// Produto
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', sql: 'm.PRODUTO', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
		produto_descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.DESCRICAO' },
		referencia: { rotulo: 'Referência do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.NUM_ORIGINAL' },
		num_fabricante: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', sql: 'p.NUM_FABRICANTE' },
		grupo: { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.GRUPO' },
		marca: { rotulo: 'Marca do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.MARCA' },
		categoria: { rotulo: 'Categoria do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.CATEGORIA', semValor: '(IFNULL(p.CATEGORIA, 0) = 0)' },
		produto_ativo: { rotulo: 'Produto ativo', grupo: 'Produto', tipo: 'sn', sql: "IF(p.ATIVO = 'N', 'N', 'S')" },
		mov_saldo: { rotulo: 'Produto movimenta M.P.T.', grupo: 'Produto', tipo: 'sn', sql: "IF(p.MOV_SALDO = 'S', 'S', 'N')" },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): terceiro, produto, data_hora, ent_sai,
 * quantidade_unidade, historico, origem_mpt e situacao_mpt.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Nº', grupo: 'Movimento', tipo: 'numero', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		data: { rotulo: 'Data', grupo: 'Movimento', tipo: 'data_hora', padrao: true, dado: 'data', ordem: 'data' },
		terceiro: { rotulo: 'Cliente/fornecedor', grupo: 'Cliente ou fornecedor', tipo: 'terceiro', fixa: true, padrao: true, dado: 'terceiro_nome', ordem: 'terceiro' },
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'produto_descricao', ordem: 'produto' },
		ent_sai: { rotulo: 'E/S', grupo: 'Movimento', tipo: 'ent_sai', padrao: true, dado: 'ent_sai', ordem: 'ent_sai' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Quantidade e custo', tipo: 'quantidade_unidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		origem: { rotulo: 'Origem', grupo: 'Movimento', tipo: 'origem_mpt', padrao: true, dado: 'origem', ordem: 'origem' },
		historico: { rotulo: 'Histórico', grupo: 'Movimento', tipo: 'historico', padrao: true, dado: 'historico' },
		situacao: { rotulo: 'Situação', grupo: 'Movimento', tipo: 'situacao_mpt', padrao: true, dado: 'situacao', ordem: 'situacao' },

		responsavel: { rotulo: 'Responsável', grupo: 'Movimento', tipo: 'texto', dado: 'responsavel_nome', ordem: 'responsavel' },
		transacao: { rotulo: 'Transação', grupo: 'Movimento', tipo: 'texto', sql: SQL.TRANSACAO },
		serie: { rotulo: 'Série da nota', grupo: 'Movimento', tipo: 'texto', get sql() { return SQL.SERIE(); } },
		id_interna: { rotulo: 'Identificação interna', grupo: 'Movimento', tipo: 'texto', sql: "IF(m.CHAVE_MVTO = 0, NULL, NULLIF(TRIM(nf.ID_INTERNA), ''))" },
		empresa: { rotulo: 'Empresa da nota', grupo: 'Movimento', tipo: 'numero', dado: 'filial', ordem: 'empresa' },
		lotes: { rotulo: 'Lotes/séries', grupo: 'Movimento', tipo: 'texto', get sql() { return SQL.LOTES(); } },
		terceiro_doc: { rotulo: 'CPF/CNPJ', grupo: 'Cliente ou fornecedor', tipo: 'texto', sql: SQL.TERCEIRO_DOC },
		subregiao: { rotulo: 'Sub-região', grupo: 'Cliente ou fornecedor', tipo: 'texto', get sql() { return SQL.SUBREGIOES(); } },
		atividade: { rotulo: 'Ramo de atividade', grupo: 'Cliente ou fornecedor', tipo: 'texto', get sql() { return SQL.ATIVIDADES(); } },
		unidade: { rotulo: 'Unidade', grupo: 'Quantidade e custo', tipo: 'texto', dado: 'unidade' },
		quantidade_base: { rotulo: 'Quantidade base', grupo: 'Quantidade e custo', tipo: 'quantidade', dado: 'quantidade_base', ordem: 'quantidade_base' },
		valor_unitario: { rotulo: 'Valor unitário', grupo: 'Quantidade e custo', tipo: 'moeda', sql: 'm.VALOR_UNITARIO', permissao: PERMISSAO_UNITARIO },
		valor_total: { rotulo: 'Valor total', grupo: 'Quantidade e custo', tipo: 'moeda', sql: '(m.VALOR_UNITARIO * m.QUANTIDADE)', permissao: PERMISSAO_UNITARIO },
		custo_medio: { rotulo: 'Custo médio', grupo: 'Quantidade e custo', tipo: 'moeda', sql: 'm.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS },
		valor_medio: { rotulo: 'Valor (custo médio)', grupo: 'Quantidade e custo', tipo: 'moeda', sql: '(m.CUSTO_MEDIO * m.QUANTIDADE)', permissao: PERMISSAO_CUSTOS },
		referencia: { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', sql: "NULLIF(TRIM(p.NUM_ORIGINAL), '')" },
		num_fabricante: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', sql: "NULLIF(TRIM(p.NUM_FABRICANTE), '')" },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'texto', get sql() { return SQL.GRUPO(); } },
		marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'texto', get sql() { return SQL.MARCA(); } },
		categoria: { rotulo: 'Categoria', grupo: 'Produto', tipo: 'texto', get sql() { return SQL.CATEGORIA(); } },
		produto_ativo: { rotulo: 'Produto ativo', grupo: 'Produto', tipo: 'sn', sql: "IF(p.ATIVO = 'N', 'N', 'S')" },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Só acertos manuais', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['acerto'] }] } },
	{ nome: 'Movimentos dos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Acertos estornados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['estornado'] }] } },
	{ nome: 'Produtos que não movimentam M.P.T.', definicao: { op: 'E', itens: [{ campo: 'mov_saldo', operador: 'nao' }] } },
];

/** Valores que o usuário pode ver: custo (009.11 "Visualizar custos" ou 325.02) e valor unitário (325.03). */
async function valoresPermitidos(req) {
	const tem = (codigo) => (req ? helper.verificarPermissao(codigo, req.userId) : false);
	const [custos, custosRelatorio, unitario] = await Promise.all([tem(PERMISSAO_CUSTOS), tem(PERMISSAO_CUSTO_RELATORIO), tem(PERMISSAO_UNITARIO)]);
	return { custo: !!(custos || custosRelatorio), unitario: !!unitario };
}

/** Campos e colunas de custo só com 009.11 ou 325.02; os de valor unitário só com 325.03. */
async function permitido(req) {
	const v = await valoresPermitidos(req);
	return (chave, campo) => !campo.permissao || (campo.permissao === PERMISSAO_CUSTOS && v.custo) || (campo.permissao === PERMISSAO_UNITARIO && v.unitario);
}

/** Consultar a tela: 324.01 (Acertos de saldos) ou 325.01 (Movimentação de saldo/R.M.A.). */
async function podeConsultar(req) {
	return !!(await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId) || await helper.verificarPermissao(PERMISSAO_RELATORIO, req.userId));
}

const consultar = (sql) => principal.query(sql, { type: QueryTypes.SELECT });
const doMapa = (m) => Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/** GET /acerto_mpt/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		if (!(await podeConsultar(req))) return res.status(403).json({ message: 'Sem permissão para consultar os acertos MPT (324.01) nem a movimentação de saldo/R.M.A. (325.01).' });
		const [responsaveis, transacoes, empresas, grupos, marcas, categorias, series, subregioes] = await Promise.all([
			consultar(`SELECT DISTINCT v.CODIGO valor, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) texto FROM ${PRI()}.mvto_saldos m
				JOIN ${PUB()}.cad_vend v ON v.CODIGO = m.RESPONSAVEL ORDER BY 2`).catch(() => []),
			consultar(`SELECT DISTINCT tr.CODIGO valor, CONCAT(tr.CODIGO, ' - ', TRIM(tr.NOME)) texto FROM ${PRI()}.transacoes tr WHERE tr.MOV_SALDO IN ('E', 'S') ORDER BY tr.CODIGO`).catch(() => []),
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB()}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB()}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB()}.cad_categ ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(LPAD(FILIAL, 2, '0'), '/', TRIM(NOME)) texto FROM ${PRI()}.series ORDER BY FILIAL, NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB()}.subregioes ORDER BY NOME`).catch(() => []),
		]);
		const opcoes = {
			origem: doMapa(ORIGENS), ent_sai: doMapa(ENT_SAI), situacao: doMapa(SITUACOES), responsavel: responsaveis, transacao: transacoes, empresa: empresas, grupo: grupos, marca: marcas,
			categoria: categorias, serie: series, subregiao: subregioes, lote_situacao: doMapa(SITUACOES_LOTE),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos acertos MPT:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, valoresPermitidos, podeConsultar, catalogo, SQL, SITUACOES, ENT_SAI, ORIGENS, PREFIXO_ESTORNO, NUMERO_ESTORNADO,
	PERMISSAO_CUSTOS, PERMISSAO_CONSULTAR, PERMISSAO_RELATORIO, PERMISSAO_CUSTO_RELATORIO, PERMISSAO_UNITARIO,
};
