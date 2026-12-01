const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const { PRINCIPAL } = require('../../utils/usos');
const { TIPOS, sqlNomeTipo } = require('../../utils/produto_tipos');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Produtos > Grades (index em grade_cadastro.js).
 * As expressões usam o apelido "g" (grades) da listagem. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 *
 * Estoque atual da grade, como a consulta de grades do desktop (Grades.pas, "Exibir est. atual"): soma de
 * prod_setor.ESTOQUE das variações nos setores com EST_ATUAL = 'X'. No SAX Web vale só o estoque dos setores das
 * empresas liberadas para o usuário: `filtroSetor` é a condição de utils/filiais_usuario.js sobre "st.FILIAL"
 * (vazio para todas), montada pela listagem.
 *
 * Os rótulos de Identificação 1 (NUM_ORIGINAL) e 2 (OUTRO_COD) seguem os parâmetros do sistema
 * DESCRICAO_IDENTIFICACAO_1/2, como o cadastro de produtos (produto_vinculos.js).
 */

const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

const ORIGENS = {
	0: '0 - Nacional', 1: '1 - Estrangeira (importação direta)', 2: '2 - Estrangeira (mercado interno)',
	3: '3 - Nacional, conteúdo de importação acima de 40%', 4: '4 - Nacional, processos produtivos básicos',
	5: '5 - Nacional, conteúdo de importação até 40%', 6: '6 - Estrangeira sem similar (importação direta)',
	7: '7 - Estrangeira sem similar (mercado interno)', 8: '8 - Nacional, conteúdo de importação acima de 70%',
};

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const ESTOQUE = (filtroSetor = '') => `(SELECT COALESCE(SUM(ps.ESTOQUE), 0) FROM cad_prod pv
	JOIN ${PRINCIPAL}.prod_setor ps ON ps.PRODUTO = pv.CODIGO
	JOIN ${PRINCIPAL}.setores st ON st.CODIGO = ps.SETOR AND st.EST_ATUAL = 'X'
	WHERE pv.GRADE = g.CODIGO${filtroSetor})`;
const VARIACOES = '(SELECT COUNT(*) FROM cad_prod pv WHERE pv.GRADE = g.CODIGO)';
const VARIACOES_ATIVAS = "(SELECT COUNT(*) FROM cad_prod pv WHERE pv.GRADE = g.CODIGO AND pv.ATIVO = 'S')";
const PRECO_PADRAO = "(SELECT t.PRECO FROM grade_tabprecos t JOIN tab_precos tp ON tp.CODIGO = t.TABELA AND tp.PADRAO = 'S' WHERE t.GRADE = g.CODIGO LIMIT 1)";
const TEM_PRECO = "IF(EXISTS (SELECT 1 FROM grade_tabprecos t JOIN tab_precos tp ON tp.CODIGO = t.TABELA AND tp.PADRAO = 'S' WHERE t.GRADE = g.CODIGO AND t.PRECO > 0), 'S', 'N')";
// Unidade básica da grade: a de fator 1 na quantidade e no valor (como o desktop)
const UNIDADE = 'FROM unid_grade u WHERE u.GRADE = g.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1';
const NCM = '(SELECT cf.NCM FROM class_fiscal cf WHERE cf.CODIGO = g.CLASS_FISCAL AND g.CLASS_FISCAL <> 0)';
const COMPOSICAO = 'FROM com_grade cg WHERE cg.GRADE = g.CODIGO';
const SERVICOS = 'FROM com_serv_grade cs WHERE cs.GRADE = g.CODIGO';
const CARACTERISTICAS = 'FROM itens_grade ig WHERE ig.GRADE = g.CODIGO';
const NOME_FORNECEDOR = "(SELECT IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) FROM cad_forn f WHERE f.CODIGO = g.ULT_FORNECEDOR AND g.ULT_FORNECEDOR <> 0)";

/** Rótulos de Identificação 1 e 2 (parâmetros do sistema; em branco, os nomes do cadastro de produtos). */
async function rotulos() {
	const s = await require('../../utils/parametros_cliente').sistema().catch(() => ({}));
	const t = (v) => String(v ?? '').trim();
	return { id1: t(s && s.DESCRICAO_IDENTIFICACAO_1) || 'Identificação 1', id2: t(s && s.DESCRICAO_IDENTIFICACAO_2) || 'Identificação 2' };
}

/** Campos do filtro avançado. */
function campos(filtroSetor = '', r = { id1: 'Identificação 1', id2: 'Identificação 2' }) {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'g.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'g.DESCRICAO' },
		descr_reduz: { rotulo: 'Descrição reduzida', grupo: 'Identificação', tipo: 'texto', sql: 'g.DESCR_REDUZ' },
		num_original: { rotulo: r.id1, grupo: 'Identificação', tipo: 'texto', sql: 'g.NUM_ORIGINAL' },
		outro_cod: { rotulo: r.id2, grupo: 'Identificação', tipo: 'texto', sql: 'g.OUTRO_COD' },

		// Classificação
		ativo: { rotulo: 'Ativa', grupo: 'Classificação', tipo: 'sn', sql: 'g.ATIVO' },
		tipo: { rotulo: 'Tipo', grupo: 'Classificação', tipo: 'lista', sql: 'g.TIPO', semValor: '(g.TIPO IS NULL)' },
		grupo: { rotulo: 'Grupo', grupo: 'Classificação', tipo: 'lista', sql: 'g.GRUPO', semValor: '(g.GRUPO = 0)' },
		// O código do subgrupo só vale dentro do grupo: o valor é "grupo:subgrupo"
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Classificação', tipo: 'lista', valorTexto: true, sql: "CONCAT(g.GRUPO, ':', g.SUBGRUPO)", semValor: '(g.SUBGRUPO = 0)' },
		marca: { rotulo: 'Marca', grupo: 'Classificação', tipo: 'lista', sql: 'g.MARCA', semValor: '(g.MARCA = 0)' },
		categoria: { rotulo: 'Categoria', grupo: 'Classificação', tipo: 'lista', sql: 'g.CATEGORIA', semValor: '(g.CATEGORIA = 0)' },
		unidade: {
			rotulo: 'Unidade', grupo: 'Classificação', tipo: 'lista', valorTexto: true, sql: 'g.CODIGO',
			emLista: (valores) => `EXISTS (SELECT 1 ${UNIDADE} AND TRIM(u.SIGLA) IN (${valores}))`,
			semValor: `(NOT EXISTS (SELECT 1 ${UNIDADE}))`,
		},

		// Variações
		qtd_variacoes: { rotulo: 'Quantidade de variações', grupo: 'Variações', tipo: 'numero', sql: VARIACOES },
		qtd_ativas: { rotulo: 'Variações ativas', grupo: 'Variações', tipo: 'numero', sql: VARIACOES_ATIVAS },
		variacao_ativa: { rotulo: 'Tem variação ativa', grupo: 'Variações', tipo: 'sn', sql: `IF(${VARIACOES_ATIVAS} > 0, 'S', 'N')` },
		caracteristica: {
			rotulo: 'Característica', grupo: 'Variações', tipo: 'lista', sql: 'g.CODIGO', ajuda: 'Grades que variam pela característica escolhida (ex.: cor, tamanho).',
			emLista: (valores) => `EXISTS (SELECT 1 ${CARACTERISTICAS} AND ig.CARAC IN (${valores}))`, semValor: `(NOT EXISTS (SELECT 1 ${CARACTERISTICAS}))`,
		},

		// Estoque
		estoque: {
			rotulo: 'Estoque atual', grupo: 'Estoque', tipo: 'numero', sql: ESTOQUE(filtroSetor),
			ajuda: 'Soma das variações nos setores que entram no estoque atual, das empresas liberadas para você.',
			especiais: { abaixo_minimo: { rotulo: 'abaixo do mínimo', sql: `g.ESTOQUE_MIN > 0 AND ${ESTOQUE(filtroSetor)} < g.ESTOQUE_MIN` } },
		},
		estoque_min: { rotulo: 'Estoque mínimo', grupo: 'Estoque', tipo: 'numero', sql: 'g.ESTOQUE_MIN' },
		estoque_max: { rotulo: 'Estoque máximo', grupo: 'Estoque', tipo: 'numero', sql: 'g.ESTOQUE_MAX' },
		mov_saldo: { rotulo: 'Movimenta M.P.T. (mercadoria em poder de terceiros)', grupo: 'Estoque', tipo: 'sn', sql: 'g.MOV_SALDO' },
		contr_lote_serie: { rotulo: 'Controla lote/série', grupo: 'Estoque', tipo: 'sn', sql: 'g.CONTR_LOTE_SERIE' },

		// Preço
		preco: { rotulo: 'Preço (tabela padrão)', grupo: 'Preço', tipo: 'numero', unidade: 'R$', sql: PRECO_PADRAO },
		tem_preco: { rotulo: 'Tem preço na tabela padrão', grupo: 'Preço', tipo: 'sn', sql: TEM_PRECO },

		// Compras
		ult_fornecedor: {
			rotulo: 'Fornecedor da última compra', grupo: 'Compras', tipo: 'lista', sql: 'g.ULT_FORNECEDOR', semValor: '(g.ULT_FORNECEDOR = 0)',
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
		},

		// Fiscal
		ncm: {
			rotulo: 'NCM', grupo: 'Fiscal', tipo: 'texto', normalizar: 'digitos', ajuda: 'Com ou sem pontos; "começa com 6403" pega o capítulo inteiro.',
			sql: NCM, semValor: `(${NCM} IS NULL OR TRIM(${NCM}) = '')`,
		},
		origem: { rotulo: 'Origem da mercadoria', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: 'g.ORIGEM', semValor: "(g.ORIGEM IS NULL OR TRIM(g.ORIGEM) = '')" },
		produto_sem_gtin: { rotulo: 'Sem GTIN na NF-e', grupo: 'Fiscal', tipo: 'sn', sql: 'g.PRODUTO_SEM_GTIN' },

		// Composição
		tem_composicao: { rotulo: 'Tem composição (subprodutos)', grupo: 'Composição', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 ${COMPOSICAO}), 'S', 'N')` },
		componentes: { rotulo: 'Quantidade de subprodutos', grupo: 'Composição', tipo: 'numero', sql: `(SELECT COUNT(*) ${COMPOSICAO})` },
		usa_componente: {
			rotulo: 'Usa o subproduto', grupo: 'Composição', tipo: 'lista', sql: 'g.CODIGO', ajuda: 'Grades que têm o produto escolhido na composição.',
			emLista: (valores) => `EXISTS (SELECT 1 ${COMPOSICAO} AND cg.SUBPRODUTO IN (${valores}))`, semValor: `(NOT EXISTS (SELECT 1 ${COMPOSICAO}))`,
			busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
		},
		tem_servicos: { rotulo: 'Tem serviços na composição', grupo: 'Composição', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 ${SERVICOS}), 'S', 'N')` },

		// Observações
		msg_produto: { rotulo: 'Mensagem ao vender', grupo: 'Observações', tipo: 'texto', sql: 'g.MSG_PRODUTO' },
		observacoes: { rotulo: 'Observações', grupo: 'Observações', tipo: 'texto', sql: 'g.OBSERVACOES1' },

		// Datas
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'g.DATA_CADASTRO' },
		data_lancamento: { rotulo: 'Data de lançamento', grupo: 'Datas', tipo: 'data', sql: 'g.DATA_LANCAMENTO' },
		data_recadastro: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'g.DATA_RECADASTRO' },

		// Logística
		peso: { rotulo: 'Peso', grupo: 'Logística', tipo: 'numero', sql: 'g.peso' },
		cm_cubico: { rotulo: 'Volume', grupo: 'Logística', tipo: 'numero', unidade: 'cm³', sql: 'g.cm_cubico' },
		volumes: { rotulo: 'Volumes', grupo: 'Logística', tipo: 'numero', sql: 'g.VOLUMES' },
		garantia: { rotulo: 'Garantia', grupo: 'Logística', tipo: 'numero', unidade: 'meses', sql: 'g.GARANTIA' },
	};
}

/*
 * Colunas da grid (utils/colunas_grid.js): as padrão são as da listagem anterior; as com `dado` já vêm no SELECT
 * da listagem (grade_cadastro.js, index), as com `sql` são acrescentadas só quando escolhidas.
 */
function colunas(filtroSetor = '', r = { id1: 'Identificação 1', id2: 'Identificação 2' }) {
	const c = campos(filtroSetor, r);
	return {
		grade: { rotulo: 'Grade', tipo: 'grade', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		num_original: { rotulo: r.id1, grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'num_original', ordem: 'num_original' },
		grupo: { rotulo: 'Grupo', grupo: 'Classificação', tipo: 'grupo', padrao: true, dado: 'grupo_nome', ordem: 'grupo_nome' },
		marca: { rotulo: 'Marca', grupo: 'Classificação', tipo: 'texto', padrao: true, dado: 'marca_nome', ordem: 'marca_nome' },
		qtd_variacoes: { rotulo: 'Variações', grupo: 'Variações', tipo: 'variacoes', padrao: true, dado: 'qtd_variacoes', ordem: 'qtd_variacoes' },
		preco: { rotulo: 'Preço', grupo: 'Preço', tipo: 'moeda', padrao: true, dado: 'preco', ordem: 'preco' },
		ativo: { rotulo: 'Situação', grupo: 'Classificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		outro_cod: { rotulo: r.id2, grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(g.OUTRO_COD), '')" },
		descr_reduz: { rotulo: 'Descrição reduzida', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(g.DESCR_REDUZ), '')" },
		caracteristicas: { rotulo: 'Características', grupo: 'Variações', tipo: 'texto', dado: 'eixos', ordem: false },
		qtd_ativas: { rotulo: 'Variações ativas', grupo: 'Variações', tipo: 'numero', dado: 'qtd_ativas', ordem: 'qtd_ativas' },
		estoque: { rotulo: 'Estoque atual', grupo: 'Estoque', tipo: 'quantidade', sql: c.estoque.sql },
		unidade: { rotulo: 'Unid.', grupo: 'Classificação', tipo: 'texto', sql: `(SELECT TRIM(u.SIGLA) ${UNIDADE} ORDER BY u.ITEM LIMIT 1)` },
		tipo: { rotulo: 'Tipo', grupo: 'Classificação', tipo: 'texto', sql: sqlNomeTipo('g.TIPO') },
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Classificação', tipo: 'texto', dado: 'subgrupo_nome', ordem: false },
		categoria: { rotulo: 'Categoria', grupo: 'Classificação', tipo: 'texto', sql: '(SELECT TRIM(ct.DESCRICAO) FROM cad_categ ct WHERE ct.CODIGO = g.CATEGORIA AND g.CATEGORIA <> 0)' },
		ncm: { rotulo: 'NCM', grupo: 'Fiscal', tipo: 'texto', sql: NCM },
		origem: { rotulo: 'Origem', grupo: 'Fiscal', tipo: 'texto', sql: "NULLIF(TRIM(g.ORIGEM), '')" },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('g.DATA_CADASTRO') },
		data_lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', sql: dataSql('g.DATA_LANCAMENTO') },
		ult_fornecedor: { rotulo: 'Fornecedor da última compra', grupo: 'Compras', tipo: 'texto', sql: NOME_FORNECEDOR },
		estoque_min: { rotulo: 'Estoque mínimo', grupo: 'Estoque', tipo: 'quantidade', sql: 'g.ESTOQUE_MIN' },
		estoque_max: { rotulo: 'Estoque máximo', grupo: 'Estoque', tipo: 'quantidade', sql: 'g.ESTOQUE_MAX' },
		contr_lote_serie: { rotulo: 'Controla lote/série', grupo: 'Estoque', tipo: 'sn', sql: 'g.CONTR_LOTE_SERIE' },
		mov_saldo: { rotulo: 'Movimenta M.P.T.', grupo: 'Estoque', tipo: 'sn', sql: 'g.MOV_SALDO' },
		componentes: { rotulo: 'Subprodutos', grupo: 'Composição', tipo: 'numero', sql: c.componentes.sql },
		peso: { rotulo: 'Peso', grupo: 'Logística', tipo: 'quantidade', sql: 'g.peso' },
		cm_cubico: { rotulo: 'Volume (cm³)', grupo: 'Logística', tipo: 'quantidade', sql: 'g.cm_cubico' },
		garantia: { rotulo: 'Garantia (meses)', grupo: 'Logística', tipo: 'numero', sql: 'g.GARANTIA' },
	};
}

// Filtros prontos: ponto de partida (podem ser abertos, ajustados e salvos com outro nome)
const ATALHOS = [
	{ nome: 'Sem preço na tabela padrão', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'tem_preco', operador: 'nao' }] } },
	{ nome: 'Sem NCM', definicao: { op: 'E', itens: [{ campo: 'ncm', operador: 'vazio' }] } },
	{ nome: 'Sem variação', definicao: { op: 'E', itens: [{ campo: 'qtd_variacoes', operador: 'igual', valor: 0 }] } },
	{ nome: 'Inativas com variação ativa', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }, { campo: 'variacao_ativa', operador: 'sim' }] } },
	{ nome: 'Com estoque', definicao: { op: 'E', itens: [{ campo: 'estoque', operador: 'maior', valor: 0 }] } },
	{ nome: 'Cadastradas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** Campos e colunas com os rótulos dos parâmetros e o estoque das empresas liberadas (req opcional). */
async function camposCompletos(req) {
	const filtroSetor = req ? await require('../../utils/filiais_usuario').condicao(req, 'st.FILIAL') : '';
	return campos(filtroSetor, await rotulos());
}
async function colunasCompletas(req) {
	const filtroSetor = req ? await require('../../utils/filiais_usuario').condicao(req, 'st.FILIAL') : '';
	return colunas(filtroSetor, await rotulos());
}

async function opcoes() {
	const [grupos, subgrupos, marcas, categorias, unidades, caracteristicas] = await Promise.all([
		consultar('SELECT CODIGO valor, TRIM(NOME) texto FROM cad_pgru ORDER BY NOME').catch(() => []),
		consultar(`SELECT CONCAT(s.COD_GRUPO, ':', s.CODIGO) valor, CONCAT(TRIM(g.NOME), ' › ', TRIM(s.DESCRICAO)) texto
			FROM subgrupos s JOIN cad_pgru g ON g.CODIGO = s.COD_GRUPO ORDER BY g.NOME, s.DESCRICAO`).catch(() => []),
		consultar('SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM cad_pmar ORDER BY DESCRICAO').catch(() => []),
		consultar('SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM cad_categ ORDER BY DESCRICAO').catch(() => []),
		consultar("SELECT DISTINCT TRIM(SIGLA) valor, TRIM(SIGLA) texto FROM unid_grade WHERE TRIM(SIGLA) <> '' ORDER BY 1").catch(() => []),
		consultar("SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM carac_grade WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO").catch(() => []),
	]);
	return {
		grupo: grupos, subgrupo: subgrupos, marca: marcas, categoria: categorias, unidade: unidades, caracteristica: caracteristicas,
		tipo: Object.entries(TIPOS).map(([valor, texto]) => ({ valor: Number(valor), texto })),
		origem: Object.entries(ORIGENS).map(([valor, texto]) => ({ valor, texto })),
	};
}

/** GET /grade/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const lista = await opcoes();
		const resultado = catalogoPublico(await camposCompletos(req), await permitido(req))
			.map((c) => (lista[c.campo] ? { ...c, opcoes: lista[c.campo] } : c));
		res.json({ campos: resultado, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de grades:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, camposCompletos, colunasCompletas, permitido, catalogo, ATALHOS };
