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
};

const SITUACOES = { nota: 'Movimento de nota', normal: 'Acerto', estornado: 'Acerto estornado', estorno: 'Estorno de outro acerto' };
const ENT_SAI = { E: 'Entrada', S: 'Saída' };
const ORIGENS = { acerto: 'Acerto manual', nota: 'Nota' };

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
		empresa: { rotulo: 'Empresa da nota', grupo: 'Movimento', tipo: 'lista', sql: 'nf.FILIAL' },

		// Cliente ou fornecedor
		terceiro: { rotulo: 'Nome do cliente/fornecedor', grupo: 'Cliente ou fornecedor', tipo: 'texto', sql: SQL.TERCEIRO },
		cod_cli_for: { rotulo: 'Código do cliente/fornecedor', grupo: 'Cliente ou fornecedor', tipo: 'numero', sql: 'm.COD_CLI_FOR' },
		terceiro_doc: { rotulo: 'CPF/CNPJ do cliente/fornecedor', grupo: 'Cliente ou fornecedor', tipo: 'texto', sql: SQL.TERCEIRO_DOC },

		// Quantidade e custo
		quantidade: { rotulo: 'Quantidade (unidade do movimento)', grupo: 'Quantidade e custo', tipo: 'numero', sql: SQL.QTD_DOC },
		quantidade_base: { rotulo: 'Quantidade na unidade base', grupo: 'Quantidade e custo', tipo: 'numero', sql: 'm.QUANTIDADE' },
		unidade: { rotulo: 'Unidade', grupo: 'Quantidade e custo', tipo: 'texto', sql: 'm.UNIDADE' },
		valor_unitario: { rotulo: 'Valor unitário da nota', grupo: 'Quantidade e custo', tipo: 'numero', unidade: 'R$', sql: 'm.VALOR_UNITARIO' },
		custo_medio: { rotulo: 'Custo médio gravado', grupo: 'Quantidade e custo', tipo: 'numero', unidade: 'R$', sql: 'm.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS, ajuda: 'Custo médio do produto no momento do movimento, por unidade base.' },
		valor_medio: { rotulo: 'Valor pelo custo médio', grupo: 'Quantidade e custo', tipo: 'numero', unidade: 'R$', sql: '(m.CUSTO_MEDIO * m.QUANTIDADE)', permissao: PERMISSAO_CUSTOS },

		// Produto
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', sql: 'm.PRODUTO', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
		produto_descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.DESCRICAO' },
		referencia: { rotulo: 'Referência do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.NUM_ORIGINAL' },
		num_fabricante: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', sql: 'p.NUM_FABRICANTE' },
		grupo: { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.GRUPO' },
		marca: { rotulo: 'Marca do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.MARCA' },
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
		empresa: { rotulo: 'Empresa da nota', grupo: 'Movimento', tipo: 'numero', dado: 'filial', ordem: 'empresa' },
		terceiro_doc: { rotulo: 'CPF/CNPJ', grupo: 'Cliente ou fornecedor', tipo: 'texto', sql: SQL.TERCEIRO_DOC },
		unidade: { rotulo: 'Unidade', grupo: 'Quantidade e custo', tipo: 'texto', dado: 'unidade' },
		quantidade_base: { rotulo: 'Quantidade base', grupo: 'Quantidade e custo', tipo: 'quantidade', dado: 'quantidade_base', ordem: 'quantidade_base' },
		valor_unitario: { rotulo: 'Valor unitário', grupo: 'Quantidade e custo', tipo: 'moeda', sql: 'm.VALOR_UNITARIO' },
		custo_medio: { rotulo: 'Custo médio', grupo: 'Quantidade e custo', tipo: 'moeda', sql: 'm.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS },
		valor_medio: { rotulo: 'Valor (custo médio)', grupo: 'Quantidade e custo', tipo: 'moeda', sql: '(m.CUSTO_MEDIO * m.QUANTIDADE)', permissao: PERMISSAO_CUSTOS },
		referencia: { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', sql: "NULLIF(TRIM(p.NUM_ORIGINAL), '')" },
		num_fabricante: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', sql: "NULLIF(TRIM(p.NUM_FABRICANTE), '')" },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'texto', get sql() { return SQL.GRUPO(); } },
		marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'texto', get sql() { return SQL.MARCA(); } },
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

/** Campos e colunas de custo só com "Visualizar custos" (009.11). */
async function permitido(req) {
	const custos = !!(req && await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId));
	return (chave, campo) => !campo.permissao || (campo.permissao === PERMISSAO_CUSTOS && custos);
}

const consultar = (sql) => principal.query(sql, { type: QueryTypes.SELECT });
const doMapa = (m) => Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/** GET /acerto_mpt/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar os acertos MPT (324.01).' });
		const [responsaveis, transacoes, empresas, grupos, marcas] = await Promise.all([
			consultar(`SELECT DISTINCT v.CODIGO valor, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) texto FROM ${PRI()}.mvto_saldos m
				JOIN ${PUB()}.cad_vend v ON v.CODIGO = m.RESPONSAVEL ORDER BY 2`).catch(() => []),
			consultar(`SELECT DISTINCT tr.CODIGO valor, CONCAT(tr.CODIGO, ' - ', TRIM(tr.NOME)) texto FROM ${PRI()}.transacoes tr WHERE tr.MOV_SALDO IN ('E', 'S') ORDER BY tr.CODIGO`).catch(() => []),
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB()}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB()}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
		]);
		const opcoes = { origem: doMapa(ORIGENS), ent_sai: doMapa(ENT_SAI), situacao: doMapa(SITUACOES), responsavel: responsaveis, transacao: transacoes, empresa: empresas, grupo: grupos, marca: marcas };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos acertos MPT:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, SITUACOES, ENT_SAI, ORIGENS, PREFIXO_ESTORNO, PERMISSAO_CUSTOS, NUMERO_ESTORNADO };
