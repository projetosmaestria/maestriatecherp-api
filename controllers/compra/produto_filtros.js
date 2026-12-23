const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const { PRINCIPAL } = require('../../utils/usos');
const bancoEmpresa = require('../../utils/banco_empresa');
const { TIPOS, sqlNomeTipo } = require('../../utils/produto_tipos');
const extensoes = require('../../utils/extensoes_produto');
const modulosCliente = require('../../utils/modulos_cliente');
const unidadesEstoque = require('../../services/estoque/unidades');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtros avançados da listagem de Produtos (tela Produtos do SAX Web): catálogo de campos que o usuário pode
 * combinar, incluindo campos que não aparecem na grid. As expressões usam o apelido "p" (cad_prod) da listagem
 * em controllers/compra/produto_cadastro.js. Custos só para quem tem "Visualizar custos" (009.11).
 */

const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

const PERMISSAO_CUSTOS = '009.11';
const { ORIGENS } = require('../../utils/produto_origens');
const { TIPOS_SPED } = require('../../services/sped_fiscal/tipo_item');

const ESTOQUE_TOTAL = () => `(SELECT COALESCE(SUM(e.ESTOQUE), 0) FROM ${PRINCIPAL}.prod_setor e WHERE e.PRODUTO = p.CODIGO)`;
/*
 * Unidade em que a listagem de produtos mostra e filtra o estoque (parâmetro `unidade`): saída (padrão, a de venda),
 * entrada ou base (fator 1). prod_setor.ESTOQUE fica na unidade ligada à linha (a de entrada): cada linha vai para a
 * unidade base (services/estoque/unidades.js, saldoBase) e o total é dividido pelo fator da unidade escolhida.
 */
const UNIDADES_ESTOQUE = ['saida', 'entrada', 'base'];
const unidadeEstoque = (valor) => (UNIDADES_ESTOQUE.includes(valor) ? valor : 'saida');
const CONDICAO_UNIDADE = {
	saida: "u.PADR_SAI = 'S'",
	entrada: "u.PADR_ENT = 'S'",
	base: 'ABS(IFNULL(NULLIF(u.FATOR_QTDE, 0), 1) - 1) < 0.0000001',
};
/** Sigla da unidade escolhida (sem ela, a primeira cadastrada). */
const siglaUnidade = (unidade) => `COALESCE(
			(SELECT u.SIGLA FROM unid_prod u WHERE u.PRODUTO = p.CODIGO AND ${CONDICAO_UNIDADE[unidade]} ORDER BY u.ITEM LIMIT 1),
			(SELECT u.SIGLA FROM unid_prod u WHERE u.PRODUTO = p.CODIGO ORDER BY u.ITEM LIMIT 1))`;
/** Fator de quantidade da unidade escolhida (sem ela ou com fator zero, 1). */
const fatorUnidade = (unidade) => (unidade === 'base' ? '1'
	: `IFNULL((SELECT NULLIF(u.FATOR_QTDE, 0) FROM unid_prod u WHERE u.PRODUTO = p.CODIGO AND ${CONDICAO_UNIDADE[unidade]} ORDER BY u.ITEM LIMIT 1), 1)`);
/** Saldo do produto na unidade base; `filtro` restringe as linhas de prod_setor (alias e). */
const saldoBase = (filtro = '') => `(SELECT COALESCE(SUM(${unidadesEstoque.sql.saldoBase('e', 'ue')}), 0) FROM ${PRINCIPAL}.prod_setor e
			LEFT JOIN unid_prod ue ON ue.CODIGO = e.ID_UNID_PROD WHERE e.PRODUTO = p.CODIGO${filtro})`;
/** Saldo do produto na unidade escolhida. */
const saldoNaUnidade = (unidade, filtro = '') => `ROUND(${saldoBase(filtro)} / ${fatorUnidade(unidade)}, 7)`;

/*
 * Estoque atual (como a tela Produtos do desktop, Produtos.pas: coluna "Estoque atual"): soma só os setores ativos
 * marcados como "Estoque atual" no cadastro de setores (setores.EST_ATUAL = 'X'), sem as linhas de produto de
 * referência (LIG_COD_REFERENCIA). Sem nenhum setor ativo marcado, vale a soma de todos (como a Necessidade de compra).
 */
const SETOR_ATIVO = "COALESCE(st.ATIVO, 'S') = 'S'";
const SETOR_ATUAL = "st.EST_ATUAL = 'X'";
const filtroSetores = (condicao) => ` AND IFNULL(e.LIG_COD_REFERENCIA, 0) = 0 AND e.SETOR IN (SELECT st.CODIGO FROM ${PRINCIPAL}.setores st WHERE ${condicao})`;
const SEM_SETOR_ATUAL = () => `NOT EXISTS (SELECT 1 FROM ${PRINCIPAL}.setores st WHERE ${SETOR_ATUAL} AND ${SETOR_ATIVO})`;
/** Filtro do estoque atual sem a restrição do usuário (Alteração dinâmica, Reajuste, Desbloqueio...). */
const FILTRO_ESTOQUE_ATUAL = () => filtroSetores(`${SETOR_ATIVO} AND (${SETOR_ATUAL} OR ${SEM_SETOR_ATUAL()})`);

/**
 * Setores que entram no estoque da listagem e da prévia de produtos para o usuário: setores ativos das empresas
 * liberadas e, para quem não é supervisor nem acesso restrito e tem setores vinculados (setores_vendedor), só esses
 * (como o desktop e a Movimentação de estoque). Devolve os filtros de prod_setor (alias e) de todos os setores
 * (`todos`) e só dos de estoque atual (`atual`), e a condição sobre setores (alias st) para a prévia.
 */
async function filtrosSetorEstoque(req) {
	const condicoes = [SETOR_ATIVO];
	const liberadas = await filiais.condicao(req, 'st.FILIAL');
	if (liberadas) condicoes.push(liberadas.replace(/^\s*AND\s+/i, ''));
	if (!req.restrito && !helper.ehSupervisor(req.supervisor)) {
		const vinculados = (await consultar('SELECT COD_SETOR setor FROM setores_vendedor WHERE VENDEDOR = :u', { u: Number(req.userId) || 0 }).catch(() => []))
			.map((l) => Number(l.setor)).filter((s) => Number.isInteger(s) && s > 0);
		if (vinculados.length) condicoes.push(`st.CODIGO IN (${vinculados.join(',')})`);
	}
	const [marcado] = await consultar(`SELECT 1 existe FROM ${PRINCIPAL}.setores st WHERE ${SETOR_ATUAL} AND ${SETOR_ATIVO} LIMIT 1`);
	const setores = condicoes.join(' AND ');
	const atual = marcado ? `${setores} AND ${SETOR_ATUAL}` : setores;
	return { todos: filtroSetores(setores), atual: filtroSetores(atual), condicaoSetores: setores, temSetorAtual: !!marcado };
}

/**
 * Campos de estoque do filtro avançado da listagem de produtos na unidade escolhida: "Estoque atual", "Estoque total"
 * e "Estoque em um setor" comparam na unidade da tela, nos setores que o usuário vê (`setores`, de
 * filtrosSetorEstoque); mínimo e máximo do cadastro valem na unidade base (como a Necessidade de compra), então
 * "abaixo do mínimo" e "acima do máximo" comparam o saldo na base, qualquer que seja a unidade.
 */
function camposEstoque(unidade, setores = { todos: '', atual: FILTRO_ESTOQUE_ATUAL() }) {
	const especiais = (filtro) => ({
		abaixo_minimo: { rotulo: 'abaixo do mínimo', sql: `p.ESTOQUE_MIN > 0 AND ${saldoBase(filtro)} < p.ESTOQUE_MIN` },
		acima_maximo: { rotulo: 'acima do máximo', sql: `p.ESTOQUE_MAX > 0 AND ${saldoBase(filtro)} > p.ESTOQUE_MAX` },
	});
	return {
		estoque_atual: { ...CAMPOS.estoque_atual, sql: saldoNaUnidade(unidade, setores.atual), especiais: especiais(setores.atual) },
		estoque: { ...CAMPOS.estoque, sql: saldoNaUnidade(unidade, setores.todos), especiais: especiais(setores.todos) },
		estoque_setor: { ...CAMPOS.estoque_setor, sql: (setor) => saldoNaUnidade(unidade, ` AND e.SETOR = ${setor}`) },
	};
}

const PRECO_PADRAO = `(SELECT t.PRECO FROM prod_tabprecos t JOIN tab_precos tp ON tp.CODIGO = t.TABELA AND tp.PADRAO = 'S' WHERE t.PRODUTO = p.CODIGO AND t.LIG_PROD_REFERENCIA = 0 LIMIT 1)`;
const UNIDADE_VENDA = `SELECT 1 FROM unid_prod u WHERE u.PRODUTO = p.CODIGO AND u.PADR_SAI = 'S'`;
// Fornecedores do produto (principal.for_prod) e benefícios fiscais por empresa e CST (beneficio_fiscal_produto)
const FOR_PROD = () => `FROM ${PRINCIPAL}.for_prod fp WHERE fp.PRODUTO = p.CODIGO`;
const CODIGOS_FORNECEDOR = () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(fp.COD_PROD) ORDER BY fp.COD_PROD SEPARATOR ', ') ${FOR_PROD()} AND TRIM(fp.COD_PROD) <> '')`;
// Locais do produto nos setores (seção Setores do cadastro, prod_setor.LOCAL_PRODUTO) e códigos extras (produtos_codigos_extras)
const LOCAIS_SETOR = () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(ls.LOCAL_PRODUTO) ORDER BY ls.LOCAL_PRODUTO SEPARATOR ', ') FROM ${PRINCIPAL}.prod_setor ls WHERE ls.PRODUTO = p.CODIGO AND TRIM(ls.LOCAL_PRODUTO) <> '')`;
const CODIGOS_EXTRAS = () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(ce.CODIGO_EXTRA) ORDER BY ce.CODIGO_EXTRA SEPARATOR ', ') FROM ${PRINCIPAL}.produtos_codigos_extras ce WHERE ce.PRODUTO_ID = p.CODIGO)`;
const BARRAS_EXTRAS = () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(ce.CODIGO_BARRAS) ORDER BY ce.CODIGO_EXTRA SEPARATOR ', ') FROM ${PRINCIPAL}.produtos_codigos_extras ce WHERE ce.PRODUTO_ID = p.CODIGO AND TRIM(ce.CODIGO_BARRAS) <> '')`;
// Classificação do produto (cad_prod.CLASSIFICACAO_ID → classificacao_produto, como o desktop: código e nome)
const CLASSIFICACAO = "(SELECT CONCAT(TRIM(cl.COD_CLASSIFICACAO), ' - ', TRIM(cl.NOME)) FROM classificacao_produto cl WHERE cl.ID = p.CLASSIFICACAO_ID AND p.CLASSIFICACAO_ID <> 0)";
const CODIGOS_BENEFICIO = "(SELECT GROUP_CONCAT(DISTINCT TRIM(b.CODIGO_BENEFICIO_FISCAL) ORDER BY b.CODIGO_BENEFICIO_FISCAL SEPARATOR ', ') FROM beneficio_fiscal_produto b WHERE b.PRODUTO_ID = p.CODIGO)";
// Estrutura (composição, com_prod): componentes do produto e produtos que o usam como componente
const ESTRUTURA = 'FROM com_prod ce WHERE ce.PRODUTO = p.CODIGO';
const USADO_EM = 'FROM com_prod cu WHERE cu.SUBPRODUTO = p.CODIGO';
// Custo pela composição: Σ (quantidade + perda) × custo médio do componente (× índice no indexado), como o desktop
const CUSTO_COMPOSICAO = () => `(SELECT SUM((COALESCE(ce.QUANTIDADE, 0) + COALESCE(ce.PERDA, 0)) * IF(cc.INDEXADO = 'S' AND COALESCE((SELECT pa.INDICE FROM ${PRINCIPAL}.parametros pa LIMIT 1), 0) > 0,
	cc.CUSTO_MEDIO * (SELECT pa.INDICE FROM ${PRINCIPAL}.parametros pa LIMIT 1), cc.CUSTO_MEDIO)) FROM com_prod ce JOIN cad_prod cc ON cc.CODIGO = ce.SUBPRODUTO WHERE ce.PRODUTO = p.CODIGO)`;
// "Informação" (APLICACAO) é blob gravado em latin1 pelo desktop
const INFORMACAO = 'CONVERT(p.APLICACAO USING latin1)';

// Xkey Marketplace: anúncio ativo (integrar marcado) e os SKUs do produto em qualquer empresa (cadastro compartilhado)
const XM_ANUNCIOS = "FROM produto_plug4market_anuncio xa WHERE xa.PRODUTO_ID = p.CODIGO AND TRIM(IFNULL(xa.PLUG4MARKET_ID, '')) <> ''";
const XM_ANUNCIO = `IF(EXISTS (SELECT 1 ${XM_ANUNCIOS} AND IFNULL(xa.INTEGRAR_PLUG4MARKET, 'S') <> 'N'), 'S', 'N')`;
const XM_SKU = `(SELECT GROUP_CONCAT(DISTINCT TRIM(xa.PLUG4MARKET_ID) ORDER BY TRIM(xa.PLUG4MARKET_ID) SEPARATOR ', ') ${XM_ANUNCIOS})`;

const CAMPOS = {
	// Identificação
	codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'p.CODIGO' },
	descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'p.DESCRICAO' },
	descr_reduz: { rotulo: 'Descrição reduzida', grupo: 'Identificação', tipo: 'texto', sql: 'p.DESCR_REDUZ' },
	num_fabricante: { rotulo: 'Código de barras', grupo: 'Identificação', tipo: 'texto', sql: 'p.NUM_FABRICANTE' },
	num_original: { rotulo: 'Referência', grupo: 'Identificação', tipo: 'texto', sql: 'p.NUM_ORIGINAL' },
	outro_cod: { rotulo: 'Outro código', grupo: 'Identificação', tipo: 'texto', sql: 'p.OUTRO_COD' },
	foto: { rotulo: 'Possui foto', grupo: 'Identificação', tipo: 'sn', sql: "IF(EXISTS (SELECT 1 FROM fotos_prod f WHERE f.PRODUTO = p.CODIGO), 'S', 'N')" },
	// Anexos do produto (principal.anexos_produto, "Anexar documentos" do desktop e seção Anexos do cadastro)
	anexo: { rotulo: 'Possui anexo', grupo: 'Identificação', tipo: 'sn', get sql() { return `IF(EXISTS (SELECT 1 FROM ${PRINCIPAL}.anexos_produto an WHERE an.PRODUTO_ID = p.CODIGO), 'S', 'N')`; } },
	// "Destacar" do menu de contexto (009.44): a linha aparece destacada na listagem
	destacado: { rotulo: 'Destacado na listagem', grupo: 'Identificação', tipo: 'sn', sql: "IF(p.DESTACAR_GRID = 'S', 'S', 'N')" },

	// Classificação
	ativo: { rotulo: 'Ativo', grupo: 'Classificação', tipo: 'sn', sql: 'p.ATIVO' },
	// 0 é "Consumível" (não é "sem tipo")
	tipo: { rotulo: 'Tipo', grupo: 'Classificação', tipo: 'lista', sql: 'p.TIPO', semValor: '(p.TIPO IS NULL)' },
	grupo: { rotulo: 'Grupo', grupo: 'Classificação', tipo: 'lista', sql: 'p.GRUPO', semValor: '(p.GRUPO = 0)' },
	// O código do subgrupo só vale dentro do grupo: o valor é "grupo:subgrupo"
	subgrupo: { rotulo: 'Subgrupo', grupo: 'Classificação', tipo: 'lista', valorTexto: true, sql: "CONCAT(p.GRUPO, ':', p.SUBGRUPO)", semValor: '(p.SUBGRUPO = 0)' },
	marca: { rotulo: 'Marca', grupo: 'Classificação', tipo: 'lista', sql: 'p.MARCA', semValor: '(p.MARCA = 0)' },
	categoria: { rotulo: 'Categoria', grupo: 'Classificação', tipo: 'lista', sql: 'p.CATEGORIA', semValor: '(p.CATEGORIA = 0)' },
	unidade: {
		rotulo: 'Unidade de venda', grupo: 'Classificação', tipo: 'lista', valorTexto: true, sql: 'p.CODIGO',
		emLista: (valores) => `EXISTS (${UNIDADE_VENDA} AND u.SIGLA IN (${valores}))`,
		semValor: `(NOT EXISTS (${UNIDADE_VENDA}))`,
	},
	// Qualquer unidade do produto (entrada, saída ou embalagem), pelo cadastro de unidades de medida
	// (Unidades de medida > Mais ações > Produtos desta unidade abre Produtos com este filtro)
	unidade_medida: {
		rotulo: 'Usa a unidade de medida', grupo: 'Classificação', tipo: 'lista', sql: 'p.CODIGO',
		ajuda: 'Produtos que têm a unidade em qualquer uma das unidades do cadastro (não só a de venda).',
		emLista: (valores) => `EXISTS (SELECT 1 FROM unid_prod um WHERE um.PRODUTO = p.CODIGO AND um.CODUNID IN (${valores}))`,
		semValor: '(NOT EXISTS (SELECT 1 FROM unid_prod um WHERE um.PRODUTO = p.CODIGO))',
	},
	grade: { rotulo: 'Produto de grade', grupo: 'Classificação', tipo: 'sn', sql: "IF(p.GRADE <> 0, 'S', 'N')" },
	// Variações de uma grade (Grades > Mais ações > Produtos da grade abre Produtos com este filtro)
	grade_codigo: {
		rotulo: 'Grade', grupo: 'Classificação', tipo: 'lista', sql: 'p.GRADE', semValor: '(p.GRADE = 0)',
		busca: { endpoint: '/grade/', titulo: 'Selecionar grade' },
	},

	// Estoque
	estoque_atual: {
		rotulo: 'Estoque atual', grupo: 'Estoque', tipo: 'numero',
		ajuda: 'Soma dos setores marcados como "Estoque atual" no cadastro de setores (a coluna Estoque atual da listagem).',
		get sql() { return saldoBase(FILTRO_ESTOQUE_ATUAL()); },
		especiais: {
			abaixo_minimo: { rotulo: 'abaixo do mínimo', get sql() { return `p.ESTOQUE_MIN > 0 AND ${saldoBase(FILTRO_ESTOQUE_ATUAL())} < p.ESTOQUE_MIN`; } },
			acima_maximo: { rotulo: 'acima do máximo', get sql() { return `p.ESTOQUE_MAX > 0 AND ${saldoBase(FILTRO_ESTOQUE_ATUAL())} > p.ESTOQUE_MAX`; } },
		},
	},
	estoque: {
		rotulo: 'Estoque total', grupo: 'Estoque', tipo: 'numero', get sql() { return ESTOQUE_TOTAL(); },
		especiais: {
			abaixo_minimo: { rotulo: 'abaixo do mínimo', get sql() { return `p.ESTOQUE_MIN > 0 AND ${ESTOQUE_TOTAL()} < p.ESTOQUE_MIN`; } },
			acima_maximo: { rotulo: 'acima do máximo', get sql() { return `p.ESTOQUE_MAX > 0 AND ${ESTOQUE_TOTAL()} > p.ESTOQUE_MAX`; } },
		},
	},
	estoque_setor: {
		rotulo: 'Estoque em um setor', grupo: 'Estoque', tipo: 'numero', parametro: { rotulo: 'Setor' },
		sql: (setor) => `(SELECT COALESCE(SUM(e.ESTOQUE), 0) FROM ${PRINCIPAL}.prod_setor e WHERE e.PRODUTO = p.CODIGO AND e.SETOR = ${setor})`,
	},
	estoque_min: { rotulo: 'Estoque mínimo', grupo: 'Estoque', tipo: 'numero', sql: 'p.ESTOQUE_MIN' },
	local_setor: { rotulo: 'Local nos setores', grupo: 'Estoque', tipo: 'texto', ajuda: 'Local do produto em qualquer setor (seção Setores do cadastro).', get sql() { return LOCAIS_SETOR(); } },
	codigos_extras: { rotulo: 'Códigos extras', grupo: 'Identificação', tipo: 'texto', ajuda: 'Qualquer um dos códigos extras do produto.', get sql() { return CODIGOS_EXTRAS(); } },
	classificacao_produto: { rotulo: 'Classificação do produto', grupo: 'Classificação', tipo: 'texto', ajuda: 'Código e nome da classificação (ex.: "começa com 01.02" pega a classificação e as de baixo).', sql: CLASSIFICACAO },
	estoque_max: { rotulo: 'Estoque máximo', grupo: 'Estoque', tipo: 'numero', sql: 'p.ESTOQUE_MAX' },
	lote_economico: { rotulo: 'Lote econômico', grupo: 'Estoque', tipo: 'numero', sql: 'p.LOTE_ECONOMICO' },
	tempo_compra_dias: { rotulo: 'Tempo de compra', grupo: 'Estoque', tipo: 'numero', unidade: 'dias', ajuda: 'Dias informados no próprio produto; vazio usa o do grupo ou o padrão da empresa.', sql: 'p.TEMPO_COMPRA_DIAS' },
	mov_saldo: { rotulo: 'Movimenta M.P.T. (mercadoria em poder de terceiros)', grupo: 'Estoque', tipo: 'sn', sql: 'p.MOV_SALDO' },
	contr_lote_serie: { rotulo: 'Controla lote/série', grupo: 'Estoque', tipo: 'sn', sql: 'p.CONTR_LOTE_SERIE' },
	prazo_dias_lote_mont: { rotulo: 'Prazo de validade do lote', grupo: 'Estoque', tipo: 'numero', unidade: 'dias', sql: 'p.PRAZO_DIAS_LOTE_MONT' },

	// Preço e custo
	nivel: { rotulo: 'Nível', grupo: 'Preço e custo', tipo: 'lista', valorTexto: true, sql: 'p.NIVEL', semValor: "(TRIM(p.NIVEL) = '')" },
	usar_desc: { rotulo: 'Ativar desconto máximo', grupo: 'Preço e custo', tipo: 'sn', sql: 'p.USAR_DESC' },
	preco: { rotulo: 'Preço (tabela padrão)', grupo: 'Preço e custo', tipo: 'numero', unidade: 'R$', sql: PRECO_PADRAO },
	ult_custo: { rotulo: 'Último custo', grupo: 'Preço e custo', tipo: 'numero', unidade: 'R$', sql: 'p.ULT_CUSTO', permissao: PERMISSAO_CUSTOS },
	custo_medio: { rotulo: 'Custo médio', grupo: 'Preço e custo', tipo: 'numero', unidade: 'R$', sql: 'p.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS },

	// Compras
	ult_fornecedor: {
		rotulo: 'Fornecedor da última compra', grupo: 'Compras', tipo: 'lista', sql: 'p.ULT_FORNECEDOR', semValor: '(p.ULT_FORNECEDOR = 0)',
		busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
	},
	ult_compra: { rotulo: 'Data da última compra', grupo: 'Compras', tipo: 'data', sql: 'p.ULT_COMPRA' },
	fornecedor_produto: {
		rotulo: 'Fornecedor do produto', grupo: 'Compras', tipo: 'lista', sql: 'p.CODIGO', ajuda: 'Fornecedores cadastrados no produto (seção Fornecedores do cadastro).',
		emLista: (valores) => `EXISTS (SELECT 1 ${FOR_PROD()} AND fp.FORNECEDOR IN (${valores}))`, get semValor() { return `(NOT EXISTS (SELECT 1 ${FOR_PROD()}))`; },
		busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
	},
	codigo_fornecedor: { rotulo: 'Código do produto no fornecedor', grupo: 'Compras', tipo: 'texto', get sql() { return CODIGOS_FORNECEDOR(); } },

	// Fiscal
	ncm: {
		rotulo: 'NCM', grupo: 'Fiscal', tipo: 'texto', normalizar: 'digitos', ajuda: 'Com ou sem pontos; "começa com 3208" pega o capítulo inteiro.',
		sql: '(SELECT cf.NCM FROM class_fiscal cf WHERE cf.CODIGO = p.CLASS_FISCAL)',
	},
	cest: { rotulo: 'CEST', grupo: 'Fiscal', tipo: 'texto', sql: 'p.CEST', semValor: "(p.CEST IS NULL OR TRIM(p.CEST) IN ('', '0'))" },
	origem: { rotulo: 'Origem da mercadoria', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: 'p.ORIGEM', semValor: "(p.ORIGEM IS NULL OR TRIM(p.ORIGEM) = '')" },
	tipo_item_sped: { rotulo: 'Tipo no SPED', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: 'p.TIPO_ITEM_SPED', semValor: '(p.TIPO_ITEM_SPED IS NULL)', ajuda: 'Só os produtos com o tipo informado; sem ele, o SPED Fiscal usa o tipo do produto.' },
	produto_sem_gtin: { rotulo: 'Sem GTIN na NF-e', grupo: 'Fiscal', tipo: 'sn', sql: 'p.PRODUTO_SEM_GTIN' },
	cbenef: { rotulo: 'Código de benefício fiscal (cBenef)', grupo: 'Fiscal', tipo: 'texto', sql: CODIGOS_BENEFICIO, ajuda: 'Os códigos da seção Benefício fiscal do produto, de qualquer empresa e CST.' },

	// Estrutura (composição)
	tem_estrutura: { rotulo: 'Tem estrutura (componentes)', grupo: 'Estrutura', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 ${ESTRUTURA}), 'S', 'N')` },
	componentes: { rotulo: 'Quantidade de componentes', grupo: 'Estrutura', tipo: 'numero', sql: `(SELECT COUNT(*) ${ESTRUTURA})` },
	usa_componente: {
		rotulo: 'Usa o componente', grupo: 'Estrutura', tipo: 'lista', sql: 'p.CODIGO', ajuda: 'Produtos que têm o componente escolhido na estrutura (1º nível).',
		emLista: (valores) => `EXISTS (SELECT 1 ${ESTRUTURA} AND ce.SUBPRODUTO IN (${valores}))`, semValor: `(NOT EXISTS (SELECT 1 ${ESTRUTURA}))`,
		busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar componente' },
	},
	usado_como_componente: { rotulo: 'É componente de outro produto', grupo: 'Estrutura', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 ${USADO_EM}), 'S', 'N')` },
	usado_em: { rotulo: 'Usado na estrutura de (quantidade de produtos)', grupo: 'Estrutura', tipo: 'numero', sql: `(SELECT COUNT(DISTINCT cu.PRODUTO) ${USADO_EM})` },
	custo_composicao: { rotulo: 'Custo pela composição', grupo: 'Estrutura', tipo: 'numero', unidade: 'R$', get sql() { return CUSTO_COMPOSICAO(); }, permissao: PERMISSAO_CUSTOS },
	valor_unidade_produzida: { rotulo: 'Valor por unidade produzida (PCP)', grupo: 'Estrutura', tipo: 'numero', unidade: 'R$', sql: 'p.VALOR_UNIDADE_PRODUZIDA' },
	local_produto: { rotulo: 'Local do produto (PCP)', grupo: 'Estrutura', tipo: 'texto', sql: "NULLIF(TRIM(p.LOCAL_PRODUTO), '')" },

	// Observações
	aplicacao: { rotulo: 'Informação', grupo: 'Observações', tipo: 'texto', sql: INFORMACAO },
	observacoes: { rotulo: 'Observação 1', grupo: 'Observações', tipo: 'texto', sql: 'p.OBSERVACOES1' },
	observacoes2: { rotulo: 'Observação 2', grupo: 'Observações', tipo: 'texto', sql: 'p.OBSERVACOES2' },
	observacoes3: { rotulo: 'Observação 3', grupo: 'Observações', tipo: 'texto', sql: 'p.OBSERVACOES3' },
	msg_produto: { rotulo: 'Mensagem ao vender', grupo: 'Observações', tipo: 'texto', sql: 'p.MSG_PRODUTO' },

	// Datas
	data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'p.DATA_CADASTRO' },
	data_recad: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'p.DATA_RECAD' },

	// Logística
	peso: { rotulo: 'Peso', grupo: 'Logística', tipo: 'numero', sql: 'p.peso' },
	cm_cubico: { rotulo: 'Volume', grupo: 'Logística', tipo: 'numero', unidade: 'cm³', sql: 'p.cm_cubico' },
	volumes: { rotulo: 'Volumes', grupo: 'Logística', tipo: 'numero', sql: 'p.VOLUMES' },
	garantia: { rotulo: 'Garantia', grupo: 'Logística', tipo: 'numero', unidade: 'meses', sql: 'p.GARANTIA' },

	// Xkey Marketplace (Mais ações > Xkey Marketplace): só com a integração ligada em alguma empresa liberada ao usuário
	xm_anuncio: { rotulo: 'Anunciado na MaestriaTech Marketplace', grupo: 'Integrações', tipo: 'sn', xkeymarketplace: true, sql: XM_ANUNCIO },
	xm_sku: { rotulo: 'SKU na MaestriaTech Marketplace', grupo: 'Integrações', tipo: 'texto', xkeymarketplace: true, sql: XM_SKU },
};

/*
 * Colunas da grid (utils/colunas_grid.js): as padrão são as da listagem original; as demais o usuário inclui em
 * "Colunas". As que têm `dado` já vêm no SELECT da listagem (produto_cadastro.js); as com `sql` são acrescentadas
 * só quando escolhidas. Mantenha este catálogo e o do filtro avançado (CAMPOS) alinhados ao incluir campos na tela.
 */
const COLUNAS = {
	produto: { rotulo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
	num_fabricante: { rotulo: 'Cód. barras', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'num_fabricante', ordem: 'num_fabricante' },
	grupo: { rotulo: 'Grupo', grupo: 'Classificação', tipo: 'grupo', padrao: true, dado: 'grupo_nome', ordem: 'grupo_nome' },
	marca: { rotulo: 'Marca', grupo: 'Classificação', tipo: 'texto', padrao: true, dado: 'marca_nome', ordem: 'marca_nome' },
	unidade: { rotulo: 'Unid.', grupo: 'Classificação', tipo: 'texto', padrao: true, dado: 'unidade', ordem: 'unidade' },
	preco: { rotulo: 'Preço', grupo: 'Preço e custo', tipo: 'moeda', padrao: true, dado: 'preco', ordem: 'preco' },
	// Estoque atual (setores marcados como "Estoque atual"), como a coluna da tela Produtos do desktop
	estoque: { rotulo: 'Estoque atual', grupo: 'Estoque', tipo: 'quantidade', padrao: true, dado: 'estoque', ordem: 'estoque' },
	ativo: { rotulo: 'Situação', grupo: 'Classificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

	descr_reduz: { rotulo: 'Descrição reduzida', grupo: 'Identificação', tipo: 'texto', dado: 'descr_reduz', ordem: false },
	num_original: { rotulo: 'Referência', grupo: 'Identificação', tipo: 'texto', dado: 'num_original', ordem: false },
	outro_cod: { rotulo: 'Outro código', grupo: 'Identificação', tipo: 'texto', sql: 'p.OUTRO_COD' },
	foto: { rotulo: 'Possui foto', grupo: 'Identificação', tipo: 'sn', sql: CAMPOS.foto.sql },
	anexo: { rotulo: 'Possui anexo', grupo: 'Identificação', tipo: 'sn', get sql() { return CAMPOS.anexo.sql; } },
	destacado: { rotulo: 'Destacado', grupo: 'Identificação', tipo: 'sn', sql: CAMPOS.destacado.sql },
	tipo: {
		rotulo: 'Tipo', grupo: 'Classificação', tipo: 'texto',
		sql: sqlNomeTipo('p.TIPO'),
	},
	categoria: { rotulo: 'Categoria', grupo: 'Classificação', tipo: 'texto', dado: 'categoria_nome', ordem: false },
	unidade_medida: { rotulo: 'Unidades do produto', grupo: 'Classificação', tipo: 'texto', sql: "(SELECT GROUP_CONCAT(DISTINCT TRIM(um.SIGLA) ORDER BY um.ITEM SEPARATOR ', ') FROM unid_prod um WHERE um.PRODUTO = p.CODIGO)" },
	grade_codigo: { rotulo: 'Grade', grupo: 'Classificação', tipo: 'texto', sql: '(SELECT TRIM(gr.DESCRICAO) FROM grades gr WHERE gr.CODIGO = p.GRADE AND p.GRADE <> 0)' },
	// Soma de todos os setores que o usuário vê (só entra no SELECT quando escolhida: produto_cadastro.js)
	estoque_total: { rotulo: 'Estoque total (todos os setores)', grupo: 'Estoque', tipo: 'quantidade', dado: 'estoque_total', ordem: 'estoque_total' },
	estoque_min: { rotulo: 'Estoque mínimo', grupo: 'Estoque', tipo: 'quantidade', sql: 'p.ESTOQUE_MIN' },
	local_setor: { rotulo: 'Local nos setores', grupo: 'Estoque', tipo: 'texto', get sql() { return LOCAIS_SETOR(); } },
	codigos_extras: { rotulo: 'Códigos extras', grupo: 'Identificação', tipo: 'texto', get sql() { return CODIGOS_EXTRAS(); } },
	barras_extras: { rotulo: 'Códigos de barras extras', grupo: 'Identificação', tipo: 'texto', get sql() { return BARRAS_EXTRAS(); } },
	classificacao_produto: { rotulo: 'Classificação do produto', grupo: 'Classificação', tipo: 'texto', sql: CLASSIFICACAO },
	estoque_max: { rotulo: 'Estoque máximo', grupo: 'Estoque', tipo: 'quantidade', sql: 'p.ESTOQUE_MAX' },
	lote_economico: { rotulo: 'Lote econômico', grupo: 'Estoque', tipo: 'quantidade', sql: 'p.LOTE_ECONOMICO' },
	tempo_compra_dias: { rotulo: 'Tempo de compra (dias)', grupo: 'Estoque', tipo: 'numero', sql: 'p.TEMPO_COMPRA_DIAS' },
	mov_saldo: { rotulo: 'Movimenta M.P.T.', grupo: 'Estoque', tipo: 'sn', sql: 'p.MOV_SALDO' },
	contr_lote_serie: { rotulo: 'Controla lote/série', grupo: 'Estoque', tipo: 'sn', sql: 'p.CONTR_LOTE_SERIE' },
	prazo_dias_lote_mont: { rotulo: 'Prazo de validade do lote (dias)', grupo: 'Estoque', tipo: 'numero', sql: 'p.PRAZO_DIAS_LOTE_MONT' },
	nivel: { rotulo: 'Nível', grupo: 'Preço e custo', tipo: 'texto', sql: "NULLIF(TRIM(p.NIVEL), '')" },
	usar_desc: { rotulo: 'Ativar desconto máximo', grupo: 'Preço e custo', tipo: 'sn', sql: 'p.USAR_DESC' },
	ult_custo: { rotulo: 'Último custo', grupo: 'Preço e custo', tipo: 'moeda', sql: 'p.ULT_CUSTO', permissao: PERMISSAO_CUSTOS },
	custo_medio: { rotulo: 'Custo médio', grupo: 'Preço e custo', tipo: 'moeda', sql: 'p.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS },
	ult_fornecedor: {
		rotulo: 'Fornecedor da última compra', grupo: 'Compras', tipo: 'texto',
		sql: "(SELECT IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) FROM cad_forn f WHERE f.CODIGO = p.ULT_FORNECEDOR AND p.ULT_FORNECEDOR <> 0)",
	},
	ult_compra: { rotulo: 'Última compra', grupo: 'Compras', tipo: 'data', sql: "IF(p.ULT_COMPRA > '1900-01-01', DATE_FORMAT(p.ULT_COMPRA, '%Y-%m-%d'), NULL)" },
	fornecedores_produto: {
		rotulo: 'Fornecedores do produto', grupo: 'Compras', tipo: 'texto',
		get sql() { return `(SELECT GROUP_CONCAT(DISTINCT IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) SEPARATOR ', ') FROM ${PRINCIPAL}.for_prod fp JOIN cad_forn f ON f.CODIGO = fp.FORNECEDOR WHERE fp.PRODUTO = p.CODIGO)`; },
	},
	codigo_fornecedor: { rotulo: 'Código no fornecedor', grupo: 'Compras', tipo: 'texto', get sql() { return CODIGOS_FORNECEDOR(); } },
	ncm: { rotulo: 'NCM', grupo: 'Fiscal', tipo: 'texto', sql: CAMPOS.ncm.sql },
	cest: { rotulo: 'CEST', grupo: 'Fiscal', tipo: 'texto', sql: "NULLIF(NULLIF(TRIM(p.CEST), ''), '0')" },
	origem: { rotulo: 'Origem', grupo: 'Fiscal', tipo: 'texto', sql: 'p.ORIGEM' },
	tipo_item_sped: { rotulo: 'Tipo no SPED', grupo: 'Fiscal', tipo: 'texto', sql: `CASE p.TIPO_ITEM_SPED ${Object.entries(TIPOS_SPED).map(([v, t]) => `WHEN '${v}' THEN '${t.nome}'`).join(' ')} ELSE '' END` },
	produto_sem_gtin: { rotulo: 'Sem GTIN na NF-e', grupo: 'Fiscal', tipo: 'sn', sql: 'p.PRODUTO_SEM_GTIN' },
	cbenef: { rotulo: 'Benefício fiscal (cBenef)', grupo: 'Fiscal', tipo: 'texto', sql: CODIGOS_BENEFICIO },
	tem_estrutura: { rotulo: 'Tem estrutura', grupo: 'Estrutura', tipo: 'sn', sql: CAMPOS.tem_estrutura.sql },
	componentes: { rotulo: 'Componentes', grupo: 'Estrutura', tipo: 'numero', sql: CAMPOS.componentes.sql },
	usado_em: { rotulo: 'Usado em (produtos)', grupo: 'Estrutura', tipo: 'numero', sql: CAMPOS.usado_em.sql },
	custo_composicao: { rotulo: 'Custo pela composição', grupo: 'Estrutura', tipo: 'moeda', get sql() { return CUSTO_COMPOSICAO(); }, permissao: PERMISSAO_CUSTOS },
	valor_unidade_produzida: { rotulo: 'Valor por unid. produzida', grupo: 'Estrutura', tipo: 'moeda', sql: 'p.VALOR_UNIDADE_PRODUZIDA' },
	local_produto: { rotulo: 'Local do produto (PCP)', grupo: 'Estrutura', tipo: 'texto', sql: CAMPOS.local_produto.sql },
	aplicacao: { rotulo: 'Informação', grupo: 'Observações', tipo: 'texto', sql: `NULLIF(TRIM(${INFORMACAO}), '')` },
	data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: "IF(p.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(p.DATA_CADASTRO, '%Y-%m-%d'), NULL)" },
	data_recad: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: "IF(p.DATA_RECAD > '1900-01-01', DATE_FORMAT(p.DATA_RECAD, '%Y-%m-%d'), NULL)" },
	peso: { rotulo: 'Peso', grupo: 'Logística', tipo: 'quantidade', sql: 'p.peso' },
	cm_cubico: { rotulo: 'Volume (cm³)', grupo: 'Logística', tipo: 'quantidade', sql: 'p.cm_cubico' },
	volumes: { rotulo: 'Volumes', grupo: 'Logística', tipo: 'quantidade', sql: 'p.VOLUMES' },
	garantia: { rotulo: 'Garantia (meses)', grupo: 'Logística', tipo: 'numero', sql: 'p.GARANTIA' },
	xm_anuncio: { rotulo: 'Anunciado na MaestriaTech Marketplace', grupo: 'Integrações', tipo: 'sn', xkeymarketplace: true, sql: XM_ANUNCIO },
	xm_sku: { rotulo: 'SKU na MaestriaTech Marketplace', grupo: 'Integrações', tipo: 'texto', xkeymarketplace: true, sql: XM_SKU },
};

// Filtros prontos: exemplos e ponto de partida (podem ser abertos, ajustados e salvos com outro nome)
const ATALHOS = [
	{ nome: 'Abaixo do estoque mínimo', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'estoque_atual', operador: 'abaixo_minimo' }] } },
	{ nome: 'Estoque negativo', definicao: { op: 'E', itens: [{ campo: 'estoque', operador: 'menor', valor: 0 }] } },
	{
		nome: 'Sem compra há mais de 180 dias',
		definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { op: 'OU', itens: [{ campo: 'ult_compra', operador: 'mais_de_dias', valor: 180 }, { campo: 'ult_compra', operador: 'vazio' }] }] },
	},
	{ nome: 'Sem código de barras', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'num_fabricante', operador: 'vazio' }] } },
	{ nome: 'Sem NCM', definicao: { op: 'E', itens: [{ campo: 'ncm', operador: 'vazio' }] } },
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Com estrutura (fabricados)', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'tem_estrutura', operador: 'sim' }] } },
];

/*
 * Características da engenharia (cadastro "caracteristicas", vínculo com o produto e valor em "carac_prod"): cada
 * característica cadastrada vira um campo do filtro avançado e uma coluna da grid ("carac_<código>"), com as
 * comparações do tipo dela (NUMERO ou TEXTO). O valor é gravado como texto no formato do desktop ("6000,0000000").
 * A lista é lida do banco com cache curto, então uma característica nova aparece sem mudar o código.
 */
const GRUPO_CARACTERISTICAS = 'Características da engenharia';
const DURACAO_CACHE = 60000;
const cacheCaracteristicas = bancoEmpresa.porEmpresa(() => ({ em: 0, lista: [] }));

async function caracteristicas() {
	const cache = cacheCaracteristicas();
	if (Date.now() - cache.em < DURACAO_CACHE) return cache.lista;
	const lista = await consultar("SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, TRIM(UNIDADE) unidade, COALESCE(TIPO, 'NUMERO') tipo FROM caracteristicas WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO")
		.catch(() => []);
	Object.assign(cache, { em: Date.now(), lista });
	return lista;
}

// O código vem do próprio cadastro (inteiro), nunca da tela
const VINCULO = (n) => `FROM carac_prod cp WHERE cp.PRODUTO = p.CODIGO AND cp.CARAC = ${Number(n)}`;
const VALOR_NUMERO = (n) => `(SELECT CAST(IF(LOCATE(',', cp.VALOR) > 0, REPLACE(REPLACE(cp.VALOR, '.', ''), ',', '.'), cp.VALOR) AS DECIMAL(20,7)) ${VINCULO(n)})`;
const VALOR_TEXTO = (n) => `(SELECT TRIM(cp.VALOR) ${VINCULO(n)})`;
// Número "0,0000000" é o valor vazio do desktop
const POSSUI = (n, numero) => `EXISTS (SELECT 1 ${VINCULO(n)} AND TRIM(COALESCE(cp.VALOR, '')) <> ''${numero ? " AND cp.VALOR NOT REGEXP '^[0.,]*$'" : ''})`;
const rotuloCaracteristica = (c) => `${c.descricao}${c.unidade && c.unidade.toUpperCase() !== 'UND' ? ` (${c.unidade})` : ''}`;

/*
 * Autores do produto (autores_edicao_produto: fornecedor + % de comissão de direitos autorais), como a aba Edição >
 * Autores do desktop. Só entram nos catálogos com o módulo Editora contratado (empresas_liberacao).
 */
const AUTORES = 'FROM autores_edicao_produto ap WHERE ap.PRODUTO_ID = p.CODIGO';
// Especialidades do produto (produto_especialidade), como a aba Especialidades do desktop no modo Editora
const ESPECIALIDADES = 'FROM produto_especialidade pe WHERE pe.PRODUTO_ID = p.CODIGO';
const NOME_ESPECIALIDADE = "CONCAT(TRIM(e.DESCRICAO), IF(TRIM(IFNULL(e.ESPECIFICACAO, '')) <> '', CONCAT(' - ', TRIM(e.ESPECIFICACAO)), ''))";
const NOME_FORN = "IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL))";
const CAMPOS_EDITORA = {
	autor_produto: {
		rotulo: 'Autor', grupo: 'Editora', tipo: 'lista', sql: 'p.CODIGO', ajuda: 'Autores cadastrados no produto (seção Autores do cadastro).',
		emLista: (valores) => `EXISTS (SELECT 1 ${AUTORES} AND ap.AUTOR_ID IN (${valores}))`, semValor: `(NOT EXISTS (SELECT 1 ${AUTORES}))`,
		busca: { endpoint: '/fornecedor/', titulo: 'Selecionar autor' },
	},
	comissao_autores: {
		rotulo: 'Comissão total dos autores (%)', grupo: 'Editora', tipo: 'numero', unidade: '%',
		sql: `(SELECT COALESCE(SUM(ap.COMISSAO), 0) ${AUTORES})`,
	},
	especialidade_produto: {
		rotulo: 'Especialidade', grupo: 'Editora', tipo: 'lista', sql: 'p.CODIGO', ajuda: 'Especialidades cadastradas no produto (seção Especialidades do cadastro).',
		emLista: (valores) => `EXISTS (SELECT 1 ${ESPECIALIDADES} AND pe.ESPECIALIDADE_ID IN (${valores}))`, semValor: `(NOT EXISTS (SELECT 1 ${ESPECIALIDADES}))`,
	},
};
// O nome do fornecedor é latin1 e o FORMAT devolve no conjunto da conexão: sem converter os dois para o mesmo conjunto,
// o CONCAT falha com "Illegal mix of collations" e a listagem com a coluna Autores responde 500.
const COLUNAS_EDITORA = {
	autores_produto: {
		rotulo: 'Autores', grupo: 'Editora', tipo: 'texto',
		sql: `(SELECT GROUP_CONCAT(CONCAT(CONVERT(${NOME_FORN} USING utf8mb4), ' (', CONVERT(REPLACE(FORMAT(ap.COMISSAO, 2), '.', ',') USING utf8mb4), '%)') ORDER BY ap.AUTOR_ID SEPARATOR ', ') FROM autores_edicao_produto ap JOIN cad_forn f ON f.CODIGO = ap.AUTOR_ID WHERE ap.PRODUTO_ID = p.CODIGO)`,
	},
	comissao_autores: { rotulo: 'Comissão dos autores (%)', grupo: 'Editora', tipo: 'numero', sql: CAMPOS_EDITORA.comissao_autores.sql },
	especialidades_produto: {
		rotulo: 'Especialidades', grupo: 'Editora', tipo: 'texto',
		sql: `(SELECT GROUP_CONCAT(${NOME_ESPECIALIDADE} ORDER BY pe.ID SEPARATOR ', ') FROM produto_especialidade pe JOIN especialidades e ON e.ID = pe.ESPECIALIDADE_ID WHERE pe.PRODUTO_ID = p.CODIGO)`,
	},
};
const editora = () => modulosCliente.ativo('editora').catch(() => false);

/** Campos do filtro avançado: os fixos + um por característica da engenharia. */
/**
 * Catálogo completo do filtro avançado. Com `unidade` (só a listagem de produtos), os campos de estoque comparam na
 * unidade escolhida na tela e nos setores que o usuário vê (`setores`, de filtrosSetorEstoque); sem ela (Alteração
 * dinâmica, Reajuste, Desbloqueio...), ficam como antes.
 */
async function camposCompletos(unidade, setores) {
	const extras = {};
	for (const c of await caracteristicas()) {
		const numero = c.tipo !== 'TEXTO';
		extras[`carac_${c.codigo}`] = numero
			? {
				rotulo: rotuloCaracteristica(c), grupo: GRUPO_CARACTERISTICAS, tipo: 'numero', sql: VALOR_NUMERO(c.codigo),
				especiais: {
					possui: { rotulo: 'possui (qualquer valor)', sql: POSSUI(c.codigo, true) },
					nao_possui: { rotulo: 'não possui', sql: `NOT ${POSSUI(c.codigo, true)}` },
				},
			}
			: { rotulo: rotuloCaracteristica(c), grupo: GRUPO_CARACTERISTICAS, tipo: 'texto', sql: VALOR_TEXTO(c.codigo), semValor: `(NOT ${POSSUI(c.codigo, false)})` };
	}
	// Campos dos módulos instalados ativos na empresa (licença + colunas na base; utils/extensoes_produto.js)
	return { ...CAMPOS, ...(unidade ? camposEstoque(unidadeEstoque(unidade), setores) : {}), ...(await editora() ? CAMPOS_EDITORA : {}), ...extras, ...await extensoes.camposFiltro() };
}

/** Colunas da grid: as fixas + uma por característica da engenharia. */
async function colunasCompletas() {
	const extras = {};
	for (const c of await caracteristicas()) {
		extras[`carac_${c.codigo}`] = {
			rotulo: rotuloCaracteristica(c), grupo: GRUPO_CARACTERISTICAS, tipo: c.tipo === 'TEXTO' ? 'texto' : 'quantidade',
			sql: c.tipo === 'TEXTO' ? VALOR_TEXTO(c.codigo) : VALOR_NUMERO(c.codigo),
		};
	}
	// Colunas dos módulos instalados ativos na empresa (licença + colunas na base; utils/extensoes_produto.js)
	return { ...COLUNAS, ...(await editora() ? COLUNAS_EDITORA : {}), ...extras, ...await extensoes.colunasGrid() };
}

/** A Xkey Marketplace está ligada em alguma empresa liberada ao usuário (falha ao consultar = desligada). */
async function xkeyMarketplaceAtiva(req) {
	try {
		const ativas = (await require('../../services/integracao/plug4market/anuncios').empresasDaIntegracao()).filter((e) => e.ativo);
		if (!ativas.length) return false;
		const permitidas = await filiais.permitidas(req);
		return ativas.some((e) => permitidas === null || permitidas.includes(e.empresa));
	} catch (erro) {
		return false;
	}
}

/**
 * (chave, campo) => o usuário pode usar o campo. Campos de integração (`xkeymarketplace: true`) só existem com a
 * integração ligada em alguma empresa liberada (regra dos campos de integração: ocultar, e não avisar).
 */
async function permissaoDosCampos(req) {
	const custos = await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId);
	const xkey = await xkeyMarketplaceAtiva(req);
	// Permissões próprias dos campos dos módulos instalados (conferidas uma vez)
	const outras = {};
	for (const c of Object.values({ ...await extensoes.camposFiltro(), ...await extensoes.colunasGrid() })) {
		if (c.permissao && c.permissao !== PERMISSAO_CUSTOS && outras[c.permissao] === undefined) outras[c.permissao] = await helper.verificarPermissao(c.permissao, req.userId);
	}
	return (chave, campo) => (!campo.xkeymarketplace || xkey)
		&& (!campo.permissao || (campo.permissao === PERMISSAO_CUSTOS ? custos : !!outras[campo.permissao]));
}

/** Opções das listas pequenas (a de fornecedor é buscada na tela). */
async function opcoes() {
	const [grupos, subgrupos, marcas, categorias, unidades, niveis, setores, cadastroUnidades, especialidades] = await Promise.all([
		consultar('SELECT CODIGO valor, TRIM(NOME) texto FROM cad_pgru ORDER BY NOME'),
		consultar(`SELECT CONCAT(s.COD_GRUPO, ':', s.CODIGO) valor, CONCAT(TRIM(g.NOME), ' › ', TRIM(s.DESCRICAO)) texto
			FROM subgrupos s JOIN cad_pgru g ON g.CODIGO = s.COD_GRUPO ORDER BY g.NOME, s.DESCRICAO`),
		consultar('SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM cad_pmar ORDER BY DESCRICAO'),
		consultar('SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM cad_categ ORDER BY DESCRICAO'),
		consultar("SELECT DISTINCT TRIM(SIGLA) valor, TRIM(SIGLA) texto FROM unid_prod WHERE PADR_SAI = 'S' AND TRIM(SIGLA) <> '' ORDER BY 1"),
		consultar("SELECT DISTINCT LEFT(TRIM(SIGLA), 1) valor, CONCAT(LEFT(TRIM(SIGLA), 1), IF(TRIM(COALESCE(DESCRICAO, '')) NOT IN ('', TRIM(SIGLA)), CONCAT(' - ', TRIM(DESCRICAO)), '')) texto FROM niveis WHERE TRIM(COALESCE(SIGLA, '')) <> '' ORDER BY 1").catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PRINCIPAL}.setores ORDER BY NOME`).catch(() => []),
		consultar("SELECT CODIGO valor, CONCAT(TRIM(SIGLA), ' - ', TRIM(DESCRICAO)) texto FROM cad_unid ORDER BY SIGLA"),
		// Só usada com o módulo Editora (campo especialidade_produto)
		consultar(`SELECT e.ID valor, ${NOME_ESPECIALIDADE} texto FROM especialidades e WHERE e.ID > 0 ORDER BY 2`).catch(() => []),
	]);
	return {
		grupo: grupos, subgrupo: subgrupos, marca: marcas, categoria: categorias, unidade: unidades, unidade_medida: cadastroUnidades,
		tipo: Object.entries(TIPOS).map(([valor, texto]) => ({ valor: Number(valor), texto })),
		nivel: niveis,
		tipo_item_sped: Object.entries(TIPOS_SPED).map(([valor, t]) => ({ valor, texto: t.nome })),
		origem: Object.entries(ORIGENS).map(([valor, texto]) => ({ valor, texto })),
		estoque_setor: setores,
		especialidade_produto: especialidades,
	};
}

/** GET /produto/cadastro/filtros — campos, operadores, opções das listas e atalhos dos filtros avançados. */
module.exports.catalogo = async function (req, res) {
	try {
		const permitido = await permissaoDosCampos(req);
		const lista = await opcoes();
		const campos = catalogoPublico(await camposCompletos(), permitido).map((c) => {
			if (c.parametro) c.parametro.opcoes = lista[c.campo] || [];
			else if (lista[c.campo]) c.opcoes = lista[c.campo];
			return c;
		});
		res.json({ campos, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de produtos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
};

module.exports.CAMPOS = CAMPOS;
module.exports.ORIGENS = ORIGENS;
module.exports.COLUNAS = COLUNAS;
module.exports.camposCompletos = camposCompletos;
module.exports.colunasCompletas = colunasCompletas;
module.exports.permissaoDosCampos = permissaoDosCampos;
module.exports.unidadeEstoque = unidadeEstoque;
module.exports.siglaUnidade = siglaUnidade;
module.exports.saldoNaUnidade = saldoNaUnidade;
module.exports.filtrosSetorEstoque = filtrosSetorEstoque;
