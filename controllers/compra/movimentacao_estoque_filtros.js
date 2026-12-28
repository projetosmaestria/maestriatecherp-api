const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico, compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const { TIPOS: TIPOS_PRODUTO, sqlNomeTipo } = require('../../utils/produto_tipos');

/*
 * Compras > Movimentação de estoque: catálogos do filtro avançado, das colunas da grid e dos itens do painel.
 *
 * Duas grids, cada uma com o seu catálogo (telas de filtro_salvo e grid_preferencia):
 *  - estoque_posicao (posição por produto): campos do cadastro do produto (SQL sobre cad_prod "p") e campos
 *    calculados pela tela (estoque atual/real, entradas, saídas, saldos, custos...), que não existem no banco e são
 *    conferidos depois do cálculo da posição (montarPosicao), para o total, a paginação e a exportação baterem.
 *  - estoque_movimentos (movimentações): campos do movimento (mvto_produtos "m", setores "s") e do produto ("p"),
 *    todos em SQL, no WHERE da própria consulta.
 * E o painel (estoque_painel): indicadores e gráficos que cada usuário escolhe ver, guardados como "colunas" em
 * grid_preferencia (configuracao_grid_usuario, FORMULARIO 'SAXWEB:estoque_painel').
 *
 * Custos (009.11, "Visualizar custos" do cadastro de produtos): os campos e colunas aparecem para todos; sem a
 * permissão o campo do filtro vem bloqueado (a API recusa com 422) e a coluna mostra o cadeado.
 * As expressões usam os bancos com o nome completo (PRINCIPAL()/PUBLICO()), porque as consultas da tela rodam na
 * conexão do banco principal. Nada do que vem da tela vira SQL fora destes catálogos (utils/filtro_avancado.js).
 */

const PERMISSAO_CUSTOS = '009.11';
const AVISO_CUSTOS = 'Sem a permissão Visualizar custos (009.11): Cadastros > Colaboradores > Permissões de Acesso > Compra e Estoque > 009 - Cadastro de produtos.';

const PRINCIPAL = () => '`' + bancoEmpresa.prefixo() + '_principal`';
const PUBLICO = () => '`' + bancoEmpresa.prefixo() + '_publico`';
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const ENT_SAI = { E: 'Entrada', S: 'Saída', X: 'Não movimentou estoque' };
const nomeFornecedor = (alias) => `IF(${alias}.NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(${alias}.NOME_FANTASIA), TRIM(${alias}.RAZAO_SOCIAL))`;

/*
 * Preços da aba "Definição de preços" do cadastro do produto (prod_tabprecos), na tabela de preços padrão
 * (tab_precos.PADRAO = 'S'), como a coluna Preço da listagem de produtos: preço de venda (PRECO) e preço
 * promocional (PROMOCAO), este só enquanto a promoção vale (sem validade = tempo indeterminado).
 */
const precoTabelaPadrao = (campo, condicao = '') => `(SELECT pt.${campo} FROM ${PUBLICO()}.prod_tabprecos pt
	JOIN ${PUBLICO()}.tab_precos tp ON tp.CODIGO = pt.TABELA AND tp.PADRAO = 'S'
	WHERE pt.PRODUTO = p.CODIGO AND IFNULL(pt.LIG_PROD_REFERENCIA, 0) = 0${condicao} ORDER BY pt.CODIGO LIMIT 1)`;
const PRECO_VENDA = () => precoTabelaPadrao('PRECO');
const PRECO_PROMOCIONAL = () => precoTabelaPadrao('PROMOCAO',
	" AND pt.PROMOCAO > 0 AND (pt.VALID_PROM IS NULL OR pt.VALID_PROM < '1900-01-01' OR pt.VALID_PROM >= CURDATE())");
/*
 * Engenharia (estrutura do produto, com_prod): os componentes do 1º nível como "código - descrição (qtd. N)",
 * na ordem da estrutura. A quantidade (decimal) sai com vírgula e sem zeros à direita; numérica no CONCAT, para não
 * misturar a collation do cadastro (latin1) com a da conexão.
 */
const ESTRUTURA = () => `FROM ${PUBLICO()}.com_prod ce WHERE ce.PRODUTO = p.CODIGO`;
const ENGENHARIA = () => `(SELECT GROUP_CONCAT(CONCAT(c.CODIGO, ' - ', TRIM(c.DESCRICAO), ' (qtd. ',
		REPLACE(TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM ROUND(ce.QUANTIDADE, 3))), '.', ','), ')')
		ORDER BY ce.SEQ, ce.CODIGO SEPARATOR '; ')
	FROM ${PUBLICO()}.com_prod ce JOIN ${PUBLICO()}.cad_prod c ON c.CODIGO = ce.SUBPRODUTO WHERE ce.PRODUTO = p.CODIGO)`;

/* ---------- campos do cadastro do produto (alias "p" = cad_prod), usados nas duas grids ---------- */

function camposProduto(grupoPrefixo = '') {
	const g = (nome) => `${grupoPrefixo}${nome}`;
	const UNIDADE_VENDA = `SELECT 1 FROM ${PUBLICO()}.unid_prod u WHERE u.PRODUTO = p.CODIGO AND u.PADR_SAI = 'S'`;
	const FOR_PROD = `FROM ${PRINCIPAL()}.for_prod fp WHERE fp.PRODUTO = p.CODIGO`;
	return {
		codigo_produto: { rotulo: 'Código do produto', grupo: g('Identificação'), tipo: 'numero', sql: 'p.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: g('Identificação'), tipo: 'texto', sql: 'p.DESCRICAO' },
		num_fabricante: { rotulo: 'Código de barras', grupo: g('Identificação'), tipo: 'texto', sql: 'p.NUM_FABRICANTE' },
		num_original: { rotulo: 'Identificação 1 (referência)', grupo: g('Identificação'), tipo: 'texto', sql: 'p.NUM_ORIGINAL' },
		outro_cod: { rotulo: 'Identificação 2', grupo: g('Identificação'), tipo: 'texto', sql: 'p.OUTRO_COD' },

		ativo: { rotulo: 'Produto ativo', grupo: g('Classificação'), tipo: 'sn', sql: 'p.ATIVO' },
		// 0 é "Consumível" (não é "sem tipo")
		tipo_produto: { rotulo: 'Tipo do produto', grupo: g('Classificação'), tipo: 'lista', sql: 'p.TIPO', semValor: '(p.TIPO IS NULL)' },
		grupo: { rotulo: 'Grupo', grupo: g('Classificação'), tipo: 'lista', sql: 'p.GRUPO', semValor: '(p.GRUPO = 0)' },
		// O código do subgrupo só vale dentro do grupo: o valor é "grupo:subgrupo"
		subgrupo: { rotulo: 'Subgrupo', grupo: g('Classificação'), tipo: 'lista', valorTexto: true, sql: "CONCAT(p.GRUPO, ':', p.SUBGRUPO)", semValor: '(p.SUBGRUPO = 0)' },
		marca: { rotulo: 'Marca', grupo: g('Classificação'), tipo: 'lista', sql: 'p.MARCA', semValor: '(p.MARCA = 0)' },
		categoria: { rotulo: 'Categoria', grupo: g('Classificação'), tipo: 'lista', sql: 'p.CATEGORIA', semValor: '(p.CATEGORIA = 0)' },
		unidade_venda: {
			rotulo: 'Unidade de venda', grupo: g('Classificação'), tipo: 'lista', valorTexto: true, sql: 'p.CODIGO',
			emLista: (valores) => `EXISTS (${UNIDADE_VENDA} AND u.SIGLA IN (${valores}))`,
			semValor: `(NOT EXISTS (${UNIDADE_VENDA}))`,
		},
		ncm: {
			rotulo: 'NCM', grupo: g('Classificação'), tipo: 'texto', normalizar: 'digitos', ajuda: 'Com ou sem pontos; "começa com 3208" pega o capítulo inteiro.',
			sql: `(SELECT cf.NCM FROM ${PUBLICO()}.class_fiscal cf WHERE cf.CODIGO = p.CLASS_FISCAL)`,
		},

		contr_lote_serie: { rotulo: 'Controla lote/série', grupo: g('Estoque do cadastro'), tipo: 'sn', sql: 'p.CONTR_LOTE_SERIE' },
		lote_economico: { rotulo: 'Lote econômico', grupo: g('Estoque do cadastro'), tipo: 'numero', sql: 'p.LOTE_ECONOMICO' },
		// Localização do produto no setor (prod_setor.LOCAL_PRODUTO, coluna "Local" da consulta Produtos nos setores do desktop),
		// nos setores filtrados na tela (:setores vem dos filtros da consulta)
		local_setor: {
			rotulo: 'Localização no setor', grupo: g('Estoque do cadastro'), tipo: 'texto', ajuda: 'Local do produto no setor de estoque (nos setores filtrados).',
			sql: `(SELECT GROUP_CONCAT(DISTINCT TRIM(ls.LOCAL_PRODUTO) ORDER BY ls.LOCAL_PRODUTO SEPARATOR ', ') FROM ${PRINCIPAL()}.prod_setor ls
				WHERE ls.PRODUTO = p.CODIGO AND ls.SETOR IN (:setores) AND TRIM(COALESCE(ls.LOCAL_PRODUTO, '')) <> '')`,
		},

		fornecedor_produto: {
			rotulo: 'Fornecedor do produto', grupo: g('Compras'), tipo: 'lista', sql: 'p.CODIGO', ajuda: 'Fornecedores cadastrados no produto.',
			emLista: (valores) => `EXISTS (SELECT 1 ${FOR_PROD} AND fp.FORNECEDOR IN (${valores}))`, semValor: `(NOT EXISTS (SELECT 1 ${FOR_PROD}))`,
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
		},
		ult_fornecedor: {
			rotulo: 'Fornecedor da última compra', grupo: g('Compras'), tipo: 'lista', sql: 'p.ULT_FORNECEDOR', semValor: '(p.ULT_FORNECEDOR = 0)',
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
		},
		ult_compra: { rotulo: 'Data da última compra', grupo: g('Compras'), tipo: 'data', sql: 'p.ULT_COMPRA' },
		ult_custo: { rotulo: 'Último custo', grupo: g('Compras'), tipo: 'numero', unidade: 'R$', sql: 'p.ULT_CUSTO', permissao: PERMISSAO_CUSTOS },
		data_cadastro: { rotulo: 'Data de cadastro do produto', grupo: g('Compras'), tipo: 'data', sql: 'p.DATA_CADASTRO' },

		preco_venda: { rotulo: 'Preço de venda (tabela padrão)', grupo: g('Preços'), tipo: 'numero', unidade: 'R$', get sql() { return PRECO_VENDA(); } },
		preco_promocional: {
			rotulo: 'Preço promocional (tabela padrão)', grupo: g('Preços'), tipo: 'numero', unidade: 'R$', get sql() { return PRECO_PROMOCIONAL(); },
			ajuda: 'Só a promoção em vigor (sem validade ou com a validade a partir de hoje).',
		},

		tem_engenharia: { rotulo: 'Tem engenharia (componentes)', grupo: g('Engenharia'), tipo: 'sn', sql: `IF(EXISTS (SELECT 1 ${ESTRUTURA()}), 'S', 'N')` },
		usa_componente: {
			rotulo: 'Usa o componente', grupo: g('Engenharia'), tipo: 'lista', sql: 'p.CODIGO', ajuda: 'Produtos que têm o componente escolhido na engenharia (1º nível).',
			emLista: (valores) => `EXISTS (SELECT 1 ${ESTRUTURA()} AND ce.SUBPRODUTO IN (${valores}))`, semValor: `(NOT EXISTS (SELECT 1 ${ESTRUTURA()}))`,
			busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar componente' },
		},
	};
}

/*
 * Campos calculados da posição por produto: o valor vem da linha montada por montarPosicao (na unidade exibida) e
 * a condição é conferida em memória depois do cálculo. O `sql` é só para a validação de utils/filtro_avancado.js
 * (nunca é executado).
 */
const calculado = (rotulo, grupo, tipo, campo, extra = {}) => ({ rotulo, grupo, tipo, sql: '0', calculado: (item) => item[campo], ...extra });
const CAMPOS_CALCULADOS = {
	estoque_atual: calculado('Estoque atual', 'Posição (calculada)', 'numero', 'estoque_atual', { ajuda: 'Na unidade escolhida no filtro Unidade.' }),
	estoque_real: calculado('Estoque real', 'Posição (calculada)', 'numero', 'estoque_real', { ajuda: 'Pela fórmula do estoque real de Parâmetros.' }),
	estoque_min: calculado('Estoque mínimo', 'Posição (calculada)', 'numero', 'estoque_min'),
	estoque_max: calculado('Estoque máximo', 'Posição (calculada)', 'numero', 'estoque_max'),
	ultimo_movimento: calculado('Data do último movimento', 'Posição (calculada)', 'data', 'ultimo_movimento', { ajuda: 'Último movimento nos setores filtrados, em todo o histórico.' }),
	saldo_inicial: calculado('Saldo inicial do período', 'Período (calculado)', 'numero', 'saldo_inicial'),
	entradas: calculado('Entradas no período', 'Período (calculado)', 'numero', 'entradas'),
	saidas: calculado('Saídas no período', 'Período (calculado)', 'numero', 'saidas'),
	saldo_final: calculado('Saldo final do período', 'Período (calculado)', 'numero', 'saldo_final'),
	movimentos: calculado('Quantidade de movimentações no período', 'Período (calculado)', 'numero', 'movimentos'),
	custo_medio: calculado('Custo médio', 'Custos', 'numero', 'custo_medio', { unidade: 'R$', permissao: PERMISSAO_CUSTOS }),
	custo_venda: calculado('Custo de venda no período', 'Custos', 'numero', 'custo_venda', { unidade: 'R$', permissao: PERMISSAO_CUSTOS }),
	valor_estoque: calculado('Valor do estoque', 'Custos', 'numero', 'valor_estoque', { unidade: 'R$', permissao: PERMISSAO_CUSTOS, ajuda: 'Saldo positivo × custo médio.' }),
};

/** Campos do filtro avançado da posição por produto (tela estoque_posicao). */
function camposPosicao() {
	return { ...camposProduto(), ...CAMPOS_CALCULADOS };
}

/** Campos do filtro avançado das movimentações (tela estoque_movimentos): movimento + produto. */
function camposMovimentos() {
	const NOTA = `FROM ${PRINCIPAL()}.cad_nf n WHERE n.CODIGO = m.CHAVE_MVTO AND m.TIPO = 'F'`;
	const LOTES = `FROM ${PRINCIPAL()}.mvto_lotes_series mls JOIN ${PUBLICO()}.lotes_series ls ON ls.CODIGO = mls.LOTE_SERIE
		WHERE mls.CHAVE_MVTO = m.CHAVE_MVTO AND mls.ITEM = m.ITEM AND mls.TIPO = m.TIPO
			AND (mls.SETOR IS NULL OR mls.SETOR = 0 OR mls.SETOR = m.SETOR) AND (mls.ENT_SAI IS NULL OR mls.ENT_SAI = '' OR mls.ENT_SAI = m.ENT_SAI)`;
	return {
		data_mvto: { rotulo: 'Data', grupo: 'Movimentação', tipo: 'data', sql: 'm.DATA_MVTO' },
		tipo_mvto: { rotulo: 'Tipo de movimentação', grupo: 'Movimentação', tipo: 'lista', valorTexto: true, sql: 'm.TIPO' },
		ent_sai: { rotulo: 'Entrada / saída', grupo: 'Movimentação', tipo: 'lista', valorTexto: true, sql: 'm.ENT_SAI' },
		empresa: { rotulo: 'Empresa', grupo: 'Movimentação', tipo: 'lista', sql: 's.FILIAL' },
		setor: { rotulo: 'Setor de estoque', grupo: 'Movimentação', tipo: 'lista', sql: 'm.SETOR' },
		quantidade: { rotulo: 'Quantidade (unidade base)', grupo: 'Movimentação', tipo: 'numero', sql: 'm.QUANTIDADE', ajuda: 'Na unidade base do produto (a de fator 1).' },
		cfop: { rotulo: 'CFOP', grupo: 'Movimentação', tipo: 'texto', sql: 'm.CFOP' },
		valor_total: { rotulo: 'Valor total', grupo: 'Movimentação', tipo: 'numero', unidade: 'R$', sql: 'm.TOTAL', permissao: PERMISSAO_CUSTOS },
		custo_mvto: { rotulo: 'Custo médio do movimento', grupo: 'Movimentação', tipo: 'numero', unidade: 'R$', sql: 'm.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS },

		numero_nf: { rotulo: 'Número da nota fiscal', grupo: 'Documento', tipo: 'numero', sql: `(SELECT n.NUMERO_NF ${NOTA})`, semValor: `(NOT EXISTS (SELECT 1 ${NOTA}))` },
		chave_mvto: { rotulo: 'Nº do documento (transferência, requisição, acerto...)', grupo: 'Documento', tipo: 'numero', sql: "IF(m.TIPO = 'A' AND m.CHAVE_MVTO = 0, m.ITEM, m.CHAVE_MVTO)" },
		fornecedor_nf: {
			rotulo: 'Fornecedor da nota', grupo: 'Documento', tipo: 'lista', sql: 'm.CHAVE_MVTO',
			emLista: (valores) => `EXISTS (SELECT 1 ${NOTA} AND n.CLI_FOR = 'F' AND n.CODIGO_CLI_FOR IN (${valores}))`,
			semValor: `(NOT EXISTS (SELECT 1 ${NOTA} AND n.CLI_FOR = 'F'))`,
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
		},
		cliente_nf: {
			rotulo: 'Cliente da nota', grupo: 'Documento', tipo: 'lista', sql: 'm.CHAVE_MVTO',
			emLista: (valores) => `EXISTS (SELECT 1 ${NOTA} AND n.CLI_FOR <> 'F' AND n.CODIGO_CLI_FOR IN (${valores}))`,
			semValor: `(NOT EXISTS (SELECT 1 ${NOTA} AND n.CLI_FOR <> 'F'))`,
			busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' },
		},

		lote: {
			rotulo: 'Lote ou série', grupo: 'Lote e série', tipo: 'texto', ajuda: 'Número do lote ou da série do movimento.',
			sql: `(SELECT GROUP_CONCAT(CONCAT_WS(' ', TRIM(ls.LOTE), TRIM(ls.SERIE)) SEPARATOR ', ') ${LOTES})`,
			semValor: `(NOT EXISTS (SELECT 1 ${LOTES}))`,
		},
		validade_lote: { rotulo: 'Validade do lote', grupo: 'Lote e série', tipo: 'data', sql: `(SELECT MIN(IF(ls.DATA_VALID > '1900-01-01', ls.DATA_VALID, NULL)) ${LOTES})` },
		// Situação do lote (Movimentação de séries/lotes do desktop): movimentos com algum lote ativo/inativo; sem lote = "sem valor"
		situacao_lote: {
			rotulo: 'Situação do lote', grupo: 'Lote e série', tipo: 'lista', valorTexto: true,
			ajuda: 'Movimentos com algum lote ou série ativo ou inativo.',
			sql: `(SELECT MIN(IF(ls.ATIVO = 'N', 'N', 'S')) ${LOTES})`,
			emLista: (valores) => `EXISTS (SELECT 1 ${LOTES} AND IF(ls.ATIVO = 'N', 'N', 'S') IN (${valores}))`,
			semValor: `(NOT EXISTS (SELECT 1 ${LOTES}))`,
		},

		...camposProduto('Produto: '),
		custo_produto: { rotulo: 'Custo médio do cadastro', grupo: 'Produto: Compras', tipo: 'numero', unidade: 'R$', sql: 'p.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS },
	};
}

/* ---------- colunas da grid ---------- */

/*
 * Posição por produto (tela estoque_posicao). As com `dado` vêm na linha de montarPosicao; as com `sql` são lidas do
 * cadastro (cad_prod "p") só quando escolhidas. `ordem` = chave de ordenação de GET /movimentacao_estoque/produtos.
 * Tipos próprios: produto (código, descrição e identificações), custo (cadeado sem a 009.11), estoque_real (com a
 * composição da fórmula no título), situacao (ativo/inativo).
 */
function colunasPosicao() {
	return {
		produto: { rotulo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		estoque_min: { rotulo: 'Estoque mín.', grupo: 'Posição', tipo: 'quantidade', padrao: true, dado: 'estoque_min', ordem: 'estoque_min' },
		saldo_inicial: { rotulo: 'Saldo inicial', grupo: 'Período', tipo: 'quantidade', padrao: true, dado: 'saldo_inicial', ordem: 'saldo_inicial' },
		entradas: { rotulo: 'Entradas', grupo: 'Período', tipo: 'quantidade', padrao: true, dado: 'entradas', ordem: 'entradas' },
		saidas: { rotulo: 'Saídas', grupo: 'Período', tipo: 'quantidade', padrao: true, dado: 'saidas', ordem: 'saidas' },
		saldo_final: { rotulo: 'Saldo atual', grupo: 'Período', tipo: 'quantidade', padrao: true, dado: 'saldo_final', ordem: 'saldo_final' },
		estoque_atual: { rotulo: 'Estoque atual', grupo: 'Posição', tipo: 'quantidade', padrao: true, dado: 'estoque_atual', ordem: 'estoque_atual' },
		estoque_real: { rotulo: 'Estoque real', grupo: 'Posição', tipo: 'estoque_real', padrao: true, dado: 'estoque_real', ordem: 'estoque_real' },
		custo_medio: { rotulo: 'Custo', grupo: 'Custos', tipo: 'custo', padrao: true, dado: 'custo_medio', ordem: 'custo_medio', permissao: PERMISSAO_CUSTOS },
		custo_venda: { rotulo: 'Custo de venda', grupo: 'Custos', tipo: 'custo', padrao: true, dado: 'custo_venda', ordem: 'custo_venda', permissao: PERMISSAO_CUSTOS },
		ultimo_movimento: { rotulo: 'Dt. Últ. Movimento', grupo: 'Posição', tipo: 'data', padrao: true, dado: 'ultimo_movimento', ordem: 'ultimo_movimento' },

		valor_estoque: { rotulo: 'Valor do estoque', grupo: 'Custos', tipo: 'custo', dado: 'valor_estoque', ordem: 'valor_estoque', permissao: PERMISSAO_CUSTOS },
		estoque_max: { rotulo: 'Estoque máx.', grupo: 'Posição', tipo: 'quantidade', dado: 'estoque_max', ordem: 'estoque_max' },
		movimentos: { rotulo: 'Movimentações', grupo: 'Período', tipo: 'numero', dado: 'movimentos', ordem: 'movimentos' },
		unidade: { rotulo: 'Unidade', grupo: 'Cadastro', tipo: 'texto', dado: 'unidade' },
		grupo: { rotulo: 'Grupo', grupo: 'Cadastro', tipo: 'texto', dado: 'grupo_nome', ordem: 'grupo_nome' },
		codigo_barras: { rotulo: 'Código de barras', grupo: 'Cadastro', tipo: 'texto', dado: 'codigo_barras' },
		referencia: { rotulo: 'Identificação 1', grupo: 'Cadastro', tipo: 'texto', dado: 'referencia' },
		outro_cod: { rotulo: 'Identificação 2', grupo: 'Cadastro', tipo: 'texto', dado: 'outro_cod' },
		ativo: { rotulo: 'Situação', grupo: 'Cadastro', tipo: 'situacao', dado: 'ativo', ordem: 'ativo' },
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Cadastro', tipo: 'texto', sql: `(SELECT TRIM(sg.DESCRICAO) FROM ${PUBLICO()}.subgrupos sg WHERE sg.COD_GRUPO = p.GRUPO AND sg.CODIGO = p.SUBGRUPO AND p.SUBGRUPO <> 0)` },
		marca: { rotulo: 'Marca', grupo: 'Cadastro', tipo: 'texto', sql: `(SELECT TRIM(ma.DESCRICAO) FROM ${PUBLICO()}.cad_pmar ma WHERE ma.CODIGO = p.MARCA AND p.MARCA <> 0)` },
		categoria: { rotulo: 'Categoria', grupo: 'Cadastro', tipo: 'texto', sql: `(SELECT TRIM(ca.DESCRICAO) FROM ${PUBLICO()}.cad_categ ca WHERE ca.CODIGO = p.CATEGORIA AND p.CATEGORIA <> 0)` },
		tipo_produto: { rotulo: 'Tipo do produto', grupo: 'Cadastro', tipo: 'texto', sql: sqlNomeTipo('p.TIPO') },
		ncm: { rotulo: 'NCM', grupo: 'Cadastro', tipo: 'texto', sql: `(SELECT cf.NCM FROM ${PUBLICO()}.class_fiscal cf WHERE cf.CODIGO = p.CLASS_FISCAL)` },
		contr_lote_serie: { rotulo: 'Controla lote/série', grupo: 'Cadastro', tipo: 'sn', sql: 'p.CONTR_LOTE_SERIE' },
		local_setor: {
			rotulo: 'Localização no setor', grupo: 'Cadastro', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(DISTINCT TRIM(ls.LOCAL_PRODUTO) ORDER BY ls.LOCAL_PRODUTO SEPARATOR ', ') FROM ${PRINCIPAL()}.prod_setor ls
				WHERE ls.PRODUTO = p.CODIGO AND ls.SETOR IN (:setores) AND TRIM(COALESCE(ls.LOCAL_PRODUTO, '')) <> '')`,
		},
		ult_fornecedor: {
			rotulo: 'Fornecedor da última compra', grupo: 'Compras', tipo: 'texto',
			sql: `(SELECT ${nomeFornecedor('f')} FROM ${PUBLICO()}.cad_forn f WHERE f.CODIGO = p.ULT_FORNECEDOR AND p.ULT_FORNECEDOR <> 0)`,
		},
		ult_compra: { rotulo: 'Última compra', grupo: 'Compras', tipo: 'data', sql: "IF(p.ULT_COMPRA > '1900-01-01', DATE_FORMAT(p.ULT_COMPRA, '%Y-%m-%d'), NULL)" },
		ult_custo: { rotulo: 'Último custo', grupo: 'Custos', tipo: 'custo', sql: 'p.ULT_CUSTO', permissao: PERMISSAO_CUSTOS },
		preco_venda: { rotulo: 'Preço de venda', grupo: 'Preços', tipo: 'moeda', get sql() { return PRECO_VENDA(); } },
		preco_promocional: { rotulo: 'Preço promocional', grupo: 'Preços', tipo: 'moeda', get sql() { return PRECO_PROMOCIONAL(); } },
		engenharia: { rotulo: 'Engenharia (componentes)', grupo: 'Cadastro', tipo: 'texto', get sql() { return ENGENHARIA(); } },
	};
}

/*
 * Movimentações (tela estoque_movimentos). As com `dado` vêm na linha de GET /movimentacao_estoque/movimentos; as
 * com `sql` são acrescentadas ao SELECT só quando escolhidas (aliases m, p, s da consulta).
 */
function colunasMovimentos() {
	return {
		data: { rotulo: 'Data', tipo: 'data_hora', padrao: true, dado: 'data', ordem: 'data' },
		tipo: { rotulo: 'Tipo', tipo: 'tipo_movimento', padrao: true, dado: 'tipo_nome', ordem: 'tipo' },
		produto: { rotulo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'descricao', ordem: 'produto' },
		documento: { rotulo: 'Documento', grupo: 'Documento', tipo: 'documento', padrao: true, dado: 'documento' },
		setor: { rotulo: 'Setor', grupo: 'Movimentação', tipo: 'setor', padrao: true, dado: 'setor_nome', ordem: 'setor' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Movimentação', tipo: 'quantidade_movimento', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		lotes: { rotulo: 'Lotes/séries', grupo: 'Lote e série', tipo: 'lotes', padrao: true, dado: 'lotes' },
		valor: { rotulo: 'Valor', grupo: 'Custos', tipo: 'custo_nota', padrao: true, dado: 'total', permissao: PERMISSAO_CUSTOS },

		custo_medio: { rotulo: 'Custo médio do movimento', grupo: 'Custos', tipo: 'custo', dado: 'custo_medio', permissao: PERMISSAO_CUSTOS },
		empresa: {
			rotulo: 'Empresa', grupo: 'Movimentação', tipo: 'texto',
			sql: `(SELECT IF(TRIM(COALESCE(e.NOME_FANTASIA, '')) <> '', TRIM(e.NOME_FANTASIA), TRIM(e.RAZAO_SOCIAL)) FROM ${PRINCIPAL()}.empresas e WHERE e.FILIAL = s.FILIAL LIMIT 1)`,
		},
		participante: { rotulo: 'Cliente/fornecedor/setores', grupo: 'Documento', tipo: 'texto', dado: 'participante' },
		cfop: { rotulo: 'CFOP', grupo: 'Documento', tipo: 'texto', dado: 'cfop' },
		quantidade_mov: { rotulo: 'Quantidade no documento', grupo: 'Movimentação', tipo: 'quantidade', dado: 'quantidade_mov' },
		unidade_mov: { rotulo: 'Unidade do documento', grupo: 'Movimentação', tipo: 'texto', dado: 'unidade_mov' },
		quantidade_base: { rotulo: 'Quantidade (unidade base)', grupo: 'Movimentação', tipo: 'quantidade', dado: 'quantidade_base' },
		codigo_barras: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', dado: 'codigo_barras' },
		referencia: { rotulo: 'Identificação 1', grupo: 'Produto', tipo: 'texto', dado: 'referencia' },
		outro_cod: { rotulo: 'Identificação 2', grupo: 'Produto', tipo: 'texto', dado: 'outro_cod' },
		grupo: { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'texto', sql: `(SELECT TRIM(g.NOME) FROM ${PUBLICO()}.cad_pgru g WHERE g.CODIGO = p.GRUPO)` },
		marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'texto', sql: `(SELECT TRIM(ma.DESCRICAO) FROM ${PUBLICO()}.cad_pmar ma WHERE ma.CODIGO = p.MARCA AND p.MARCA <> 0)` },
		ncm: { rotulo: 'NCM', grupo: 'Produto', tipo: 'texto', sql: `(SELECT cf.NCM FROM ${PUBLICO()}.class_fiscal cf WHERE cf.CODIGO = p.CLASS_FISCAL)` },
		preco_venda: { rotulo: 'Preço de venda', grupo: 'Produto', tipo: 'moeda', get sql() { return PRECO_VENDA(); } },
		preco_promocional: { rotulo: 'Preço promocional', grupo: 'Produto', tipo: 'moeda', get sql() { return PRECO_PROMOCIONAL(); } },
		engenharia: { rotulo: 'Engenharia (componentes)', grupo: 'Produto', tipo: 'texto', get sql() { return ENGENHARIA(); } },
	};
}

/* ---------- itens do painel (tela estoque_painel) ---------- */

/*
 * Indicadores e gráficos que o usuário escolhe ver no painel, na ordem. O padrão é o painel original (os 12
 * indicadores e os 2 gráficos); os 3 gráficos novos ficam disponíveis para incluir. Valores em reais seguem a
 * permissão de custos (cadeado sem ela), as quantidades aparecem para todos.
 */
const ITENS_PAINEL = {
	pos_produtos: { rotulo: 'Produtos no estoque', grupo: 'Indicadores da posição do estoque', tipo: 'indicador', padrao: true },
	pos_positivo: { rotulo: 'Estoque positivo', grupo: 'Indicadores da posição do estoque', tipo: 'indicador', padrao: true },
	pos_negativo: { rotulo: 'Estoque negativo', grupo: 'Indicadores da posição do estoque', tipo: 'indicador', padrao: true },
	pos_zerado: { rotulo: 'Estoque zerado', grupo: 'Indicadores da posição do estoque', tipo: 'indicador', padrao: true },
	pos_estoque_atual: { rotulo: 'Estoque atual', grupo: 'Indicadores da posição do estoque', tipo: 'indicador', padrao: true },
	pos_estoque_real: { rotulo: 'Estoque real', grupo: 'Indicadores da posição do estoque', tipo: 'indicador', padrao: true },
	pos_abaixo_minimo: { rotulo: 'Abaixo do mínimo', grupo: 'Indicadores da posição do estoque', tipo: 'indicador', padrao: true },
	pos_valor_estoque: { rotulo: 'Valor do estoque (custos)', grupo: 'Indicadores da posição do estoque', tipo: 'indicador', padrao: true },
	per_entradas: { rotulo: 'Entradas', grupo: 'Indicadores do período', tipo: 'indicador', padrao: true },
	per_saidas: { rotulo: 'Saídas', grupo: 'Indicadores do período', tipo: 'indicador', padrao: true },
	per_saldo: { rotulo: 'Saldo do período', grupo: 'Indicadores do período', tipo: 'indicador', padrao: true },
	per_movimentos: { rotulo: 'Movimentações', grupo: 'Indicadores do período', tipo: 'indicador', padrao: true },
	graf_periodo: { rotulo: 'Entradas e saídas por dia (ou mês)', grupo: 'Gráficos', tipo: 'grafico', padrao: true },
	graf_tipos: { rotulo: 'Por tipo de movimentação', grupo: 'Gráficos', tipo: 'grafico', padrao: true },
	graf_mais_movimentados: { rotulo: 'Produtos mais movimentados', grupo: 'Gráficos', tipo: 'grafico' },
	graf_valor_setor: { rotulo: 'Valor do estoque por setor (valores com custos)', grupo: 'Gráficos', tipo: 'grafico' },
	graf_saidas_grupo: { rotulo: 'Saídas por grupo de produto (valores com custos)', grupo: 'Gráficos', tipo: 'grafico' },
};
const itensPainel = () => ITENS_PAINEL;

/* ---------- permissão, catálogo público e listas ---------- */

/** (chave, campo) => o usuário pode usar o campo (custos só com a 009.11). */
async function permitido(req) {
	const custos = await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId);
	return (chave, campo) => !campo.permissao || (campo.permissao === PERMISSAO_CUSTOS && !!custos);
}

const umaCondicao = (c) => ({ op: 'E', itens: [c] });
const temCalculado = (def, catalogo) => (def.itens || []).some((i) => (i && Array.isArray(i.itens) ? temCalculado(i, catalogo) : !!(i && catalogo[i.campo] && catalogo[i.campo].calculado)));

function lerDefinicao(definicao) {
	if (!definicao) return null;
	let def = definicao;
	if (typeof def === 'string') {
		try { def = JSON.parse(def); } catch (e) { throw new ErroFiltro('Filtro avançado inválido.'); }
	}
	if (!def || typeof def !== 'object') throw new ErroFiltro('Filtro avançado inválido.');
	return def;
}

/* Comparações em memória dos campos calculados (mesma regra do SQL de utils/filtro_avancado.js) */
function numeroValido(v) {
	if (v === null || v === undefined || v === '') return null;
	const t = String(v).trim();
	const n = typeof v === 'number' ? v : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : null;
}
const hojeIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
function diasAtras(dias) {
	const d = new Date(`${hojeIso()}T12:00:00`);
	d.setDate(d.getDate() - dias);
	return d.toISOString().slice(0, 10);
}

function compararCalculado(campo, c, bruto) {
	const op = c.operador;
	const v = c.valor;
	if (campo.tipo === 'numero') {
		const x = numeroValido(bruto) ?? 0; // COALESCE(expr, 0)
		if (op === 'entre') {
			const [a, b] = v.map(numeroValido);
			return x >= Math.min(a, b) && x <= Math.max(a, b);
		}
		const n = numeroValido(Array.isArray(v) ? v[0] : v);
		return { igual: x === n, diferente: x !== n, maior: x > n, maior_igual: x >= n, menor: x < n, menor_igual: x <= n }[op];
	}
	if (campo.tipo === 'data') {
		const d = /^\d{4}-\d{2}-\d{2}/.test(String(bruto || '')) && String(bruto) > '1900-01-01' ? String(bruto).slice(0, 10) : null;
		if (op === 'vazio') return !d;
		if (op === 'preenchido') return !!d;
		if (!d) return false;
		if (op === 'ultimos_dias') return d >= diasAtras(parseInt(Array.isArray(v) ? v[0] : v, 10));
		if (op === 'mais_de_dias') return d < diasAtras(parseInt(Array.isArray(v) ? v[0] : v, 10));
		if (op === 'entre') {
			const [a, b] = v;
			return d >= (a < b ? a : b) && d <= (a < b ? b : a);
		}
		const alvo = Array.isArray(v) ? v[0] : v;
		return { igual: d === alvo, antes: d < alvo, depois: d > alvo }[op];
	}
	if (campo.tipo === 'sn') return op === 'sim' ? bruto === 'S' : bruto !== 'S';
	return false;
}

/**
 * Filtro avançado da posição por produto, aplicado à lista já calculada (montarPosicao). Valida a definição pelo
 * catálogo (422 se inválida), confere os campos do cadastro no SQL (uma consulta com o filtro inteiro, ou uma por
 * condição quando há campos calculados misturados) e os calculados em memória. Devolve a lista filtrada.
 * `buscarCodigos(sql, repl, codigos)` => Set dos códigos de produto que atendem o SQL (consulta em cad_prod "p").
 */
async function filtrarPosicao(lista, definicao, { permitir, setores, buscarCodigos }) {
	const def = lerDefinicao(definicao);
	if (!def) return lista;
	const catalogo = camposPosicao();
	const geral = compilar(def, catalogo, { permitido: permitir });
	if (!geral.sql) return lista;
	const codigos = lista.map((p) => p.produto);

	if (!temCalculado(def, catalogo)) {
		const ok = await buscarCodigos(geral.sql, { ...geral.repl, setores }, codigos);
		return lista.filter((p) => ok.has(p.produto));
	}

	// Misturado: cada condição do cadastro vira um conjunto de códigos (SQL); as calculadas são conferidas por linha
	const conjuntos = new Map();
	const percorrer = async (g) => {
		for (const i of g.itens || []) {
			if (i && Array.isArray(i.itens)) await percorrer(i);
			else if (i && catalogo[i.campo] && !catalogo[i.campo].calculado) {
				const c = compilar(umaCondicao(i), catalogo, { permitido: permitir });
				conjuntos.set(i, c.sql ? await buscarCodigos(c.sql, { ...c.repl, setores }, codigos) : null);
			}
		}
	};
	await percorrer(def);

	// null = condição/grupo sem efeito (como os grupos vazios, que o SQL descarta)
	const avaliar = (g, item, nivel) => {
		const partes = (g.itens || []).map((i) => {
			if (i && Array.isArray(i.itens)) return avaliar(i, item, nivel + 1);
			if (!i || typeof i !== 'object' || !catalogo[i.campo]) return null;
			const campo = catalogo[i.campo];
			if (campo.calculado) return compararCalculado(campo, i, campo.calculado(item));
			const conjunto = conjuntos.get(i);
			return conjunto ? conjunto.has(item.produto) : null;
		}).filter((x) => x !== null);
		if (!partes.length) return null;
		return g.op === 'OU' ? partes.some(Boolean) : partes.every(Boolean);
	};
	return lista.filter((p) => avaliar(def, p, 1) !== false);
}

/** Campos calculados usados na definição (ex.: para ler a data do último movimento só quando precisa). */
function camposUsados(definicao) {
	const usados = new Set();
	let def;
	try { def = lerDefinicao(definicao); } catch (e) { return usados; }
	const percorrer = (g) => (g && Array.isArray(g.itens) ? g.itens : []).forEach((i) => (i && Array.isArray(i.itens) ? percorrer(i) : i && usados.add(i.campo)));
	percorrer(def);
	return usados;
}

/** Catálogo público: todos os campos; os de custo, sem a permissão, vêm com `bloqueado` (o motivo). */
function catalogoComBloqueio(catalogo, pode) {
	return catalogoPublico(catalogo).map((c) => {
		const original = catalogo[c.campo];
		return pode(c.campo, original) ? c : { ...c, bloqueado: AVISO_CUSTOS };
	});
}

async function opcoesListas(visao, setoresVisiveis) {
	const PUB = PUBLICO();
	const [grupos, subgrupos, marcas, categorias, unidades] = await Promise.all([
		consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB}.cad_pgru ORDER BY NOME`),
		consultar(`SELECT CONCAT(s.COD_GRUPO, ':', s.CODIGO) valor, CONCAT(TRIM(g.NOME), ' › ', TRIM(s.DESCRICAO)) texto
			FROM ${PUB}.subgrupos s JOIN ${PUB}.cad_pgru g ON g.CODIGO = s.COD_GRUPO ORDER BY g.NOME, s.DESCRICAO`),
		consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB}.cad_pmar ORDER BY DESCRICAO`),
		consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB}.cad_categ ORDER BY DESCRICAO`),
		consultar(`SELECT DISTINCT TRIM(SIGLA) valor, TRIM(SIGLA) texto FROM ${PUB}.unid_prod WHERE PADR_SAI = 'S' AND TRIM(SIGLA) <> '' ORDER BY 1`),
	]);
	const lista = {
		grupo: grupos, subgrupo: subgrupos, marca: marcas, categoria: categorias, unidade_venda: unidades,
		tipo_produto: Object.entries(TIPOS_PRODUTO).map(([valor, texto]) => ({ valor: Number(valor), texto })),
	};
	if (visao === 'movimentos') {
		const { TIPOS } = require('./movimentacao_estoque');
		const setores = setoresVisiveis.length
			? await consultar(`SELECT s.CODIGO valor, TRIM(s.NOME) texto, s.FILIAL filial FROM ${PRINCIPAL()}.setores s WHERE s.CODIGO IN (:setores) ORDER BY s.NOME`, { setores: setoresVisiveis })
			: [];
		const filiais = [...new Set(setores.map((s) => s.filial))];
		const empresas = filiais.length
			? await consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', IF(TRIM(COALESCE(NOME_FANTASIA, '')) <> '', TRIM(NOME_FANTASIA), TRIM(RAZAO_SOCIAL))) texto
				FROM ${PRINCIPAL()}.empresas WHERE FILIAL IN (:filiais) ORDER BY FILIAL`, { filiais })
			: [];
		Object.assign(lista, {
			tipo_mvto: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })),
			ent_sai: Object.entries(ENT_SAI).map(([valor, texto]) => ({ valor, texto })),
			situacao_lote: [{ valor: 'S', texto: 'Ativo' }, { valor: 'N', texto: 'Inativo' }],
			setor: setores.map(({ valor, texto }) => ({ valor, texto })),
			empresa: empresas,
		});
	}
	return lista;
}

// Filtros prontos: ponto de partida (podem ser abertos, ajustados e salvos com outro nome)
const ATALHOS = {
	produtos: [
		{ nome: 'Estoque abaixo do mínimo', definicao: { op: 'E', itens: [{ campo: 'estoque_min', operador: 'maior', valor: 0 }, { campo: 'ativo', operador: 'sim' }] } },
		{ nome: 'Sem movimento há mais de 180 dias', definicao: { op: 'E', itens: [{ campo: 'estoque_atual', operador: 'diferente', valor: 0 }, { op: 'OU', itens: [{ campo: 'ultimo_movimento', operador: 'mais_de_dias', valor: 180 }, { campo: 'ultimo_movimento', operador: 'vazio' }] }] } },
		{ nome: 'Estoque real menor que o mínimo', definicao: { op: 'E', itens: [{ campo: 'estoque_min', operador: 'maior', valor: 0 }, { campo: 'estoque_real', operador: 'menor', valor: 0 }] } },
		{ nome: 'Controla lote/série com saldo', definicao: { op: 'E', itens: [{ campo: 'contr_lote_serie', operador: 'sim' }, { campo: 'estoque_atual', operador: 'maior', valor: 0 }] } },
	],
	movimentos: [
		{ nome: 'Notas de entrada', definicao: { op: 'E', itens: [{ campo: 'tipo_mvto', operador: 'em', valor: ['F'] }, { campo: 'ent_sai', operador: 'em', valor: ['E'] }] } },
		{ nome: 'Acertos e balanços', definicao: { op: 'E', itens: [{ campo: 'tipo_mvto', operador: 'em', valor: ['A', 'B', 'I', 'C'] }] } },
		{ nome: 'Produtos com lote/série', definicao: { op: 'E', itens: [{ campo: 'lote', operador: 'preenchido' }] } },
	],
};

/** GET /movimentacao_estoque/filtros/:visao — campos, operadores, opções das listas e atalhos do filtro avançado. */
module.exports.catalogo = async function (req, res) {
	try {
		const visao = req.params.visao === 'movimentos' ? 'movimentos' : 'produtos';
		const { lerFiltros } = require('./movimentacao_estoque').comum;
		const f = await lerFiltros({}, req.userId);
		const pode = await permitido(req);
		const catalogo = visao === 'movimentos' ? camposMovimentos() : camposPosicao();
		const listas = await opcoesListas(visao, f.setores);
		const campos = catalogoComBloqueio(catalogo, pode).map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c));
		res.json({ campos, atalhos: ATALHOS[visao] });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da movimentação de estoque:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
};

module.exports.PERMISSAO_CUSTOS = PERMISSAO_CUSTOS;
module.exports.camposPosicao = camposPosicao;
module.exports.camposMovimentos = camposMovimentos;
module.exports.colunasPosicao = colunasPosicao;
module.exports.colunasMovimentos = colunasMovimentos;
module.exports.itensPainel = itensPainel;
module.exports.permitido = permitido;
module.exports.opcoesListas = opcoesListas;
module.exports.filtrarPosicao = filtrarPosicao;
module.exports.camposUsados = camposUsados;
module.exports.catalogoComBloqueio = catalogoComBloqueio;
module.exports.ErroFiltro = ErroFiltro;
