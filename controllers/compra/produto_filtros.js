const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const { PRINCIPAL } = require('../../utils/usos');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtros avançados da listagem de Produtos (tela Produtos do SAX Web): catálogo de campos que o usuário pode
 * combinar, incluindo campos que não aparecem na grid. As expressões usam o apelido "p" (cad_prod) da listagem
 * em controllers/compra/produto_cadastro.js. Custos só para quem tem "Visualizar custos" (009.11).
 */

const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

const PERMISSAO_CUSTOS = '009.11';
const TIPOS = { 1: 'Produto para revenda', 7: 'Produto acabado' };
const ORIGENS = {
	0: '0 - Nacional', 1: '1 - Estrangeira (importação direta)', 2: '2 - Estrangeira (mercado interno)',
	3: '3 - Nacional, conteúdo de importação acima de 40%', 4: '4 - Nacional, processos produtivos básicos',
	5: '5 - Nacional, conteúdo de importação até 40%', 6: '6 - Estrangeira sem similar (importação direta)',
	7: '7 - Estrangeira sem similar (mercado interno)', 8: '8 - Nacional, conteúdo de importação acima de 70%',
};

const ESTOQUE_TOTAL = () => `(SELECT COALESCE(SUM(e.ESTOQUE), 0) FROM ${PRINCIPAL}.prod_setor e WHERE e.PRODUTO = p.CODIGO)`;
const PRECO_PADRAO = `(SELECT t.PRECO FROM prod_tabprecos t JOIN tab_precos tp ON tp.CODIGO = t.TABELA AND tp.PADRAO = 'S' WHERE t.PRODUTO = p.CODIGO AND t.LIG_PROD_REFERENCIA = 0 LIMIT 1)`;
const UNIDADE_VENDA = `SELECT 1 FROM unid_prod u WHERE u.PRODUTO = p.CODIGO AND u.PADR_SAI = 'S'`;

const CAMPOS = {
	// Identificação
	codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'p.CODIGO' },
	descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'p.DESCRICAO' },
	descr_reduz: { rotulo: 'Descrição reduzida', grupo: 'Identificação', tipo: 'texto', sql: 'p.DESCR_REDUZ' },
	num_fabricante: { rotulo: 'Código de barras', grupo: 'Identificação', tipo: 'texto', sql: 'p.NUM_FABRICANTE' },
	num_original: { rotulo: 'Referência', grupo: 'Identificação', tipo: 'texto', sql: 'p.NUM_ORIGINAL' },
	outro_cod: { rotulo: 'Outro código', grupo: 'Identificação', tipo: 'texto', sql: 'p.OUTRO_COD' },
	foto: { rotulo: 'Possui foto', grupo: 'Identificação', tipo: 'sn', sql: "IF(EXISTS (SELECT 1 FROM fotos_prod f WHERE f.PRODUTO = p.CODIGO), 'S', 'N')" },

	// Classificação
	ativo: { rotulo: 'Ativo', grupo: 'Classificação', tipo: 'sn', sql: 'p.ATIVO' },
	tipo: { rotulo: 'Tipo', grupo: 'Classificação', tipo: 'lista', sql: 'p.TIPO', semValor: '(p.TIPO = 0)' },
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
	grade: { rotulo: 'Produto de grade', grupo: 'Classificação', tipo: 'sn', sql: "IF(p.GRADE <> 0, 'S', 'N')" },

	// Estoque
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
	estoque_max: { rotulo: 'Estoque máximo', grupo: 'Estoque', tipo: 'numero', sql: 'p.ESTOQUE_MAX' },
	lote_economico: { rotulo: 'Lote econômico', grupo: 'Estoque', tipo: 'numero', sql: 'p.LOTE_ECONOMICO' },
	mov_saldo: { rotulo: 'Movimenta estoque', grupo: 'Estoque', tipo: 'sn', sql: 'p.MOV_SALDO' },
	contr_lote_serie: { rotulo: 'Controla lote/série', grupo: 'Estoque', tipo: 'sn', sql: 'p.CONTR_LOTE_SERIE' },

	// Preço e custo
	preco: { rotulo: 'Preço (tabela padrão)', grupo: 'Preço e custo', tipo: 'numero', unidade: 'R$', sql: PRECO_PADRAO },
	ult_custo: { rotulo: 'Último custo', grupo: 'Preço e custo', tipo: 'numero', unidade: 'R$', sql: 'p.ULT_CUSTO', permissao: PERMISSAO_CUSTOS },
	custo_medio: { rotulo: 'Custo médio', grupo: 'Preço e custo', tipo: 'numero', unidade: 'R$', sql: 'p.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS },

	// Compras
	ult_fornecedor: {
		rotulo: 'Fornecedor da última compra', grupo: 'Compras', tipo: 'lista', sql: 'p.ULT_FORNECEDOR', semValor: '(p.ULT_FORNECEDOR = 0)',
		busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
	},
	ult_compra: { rotulo: 'Data da última compra', grupo: 'Compras', tipo: 'data', sql: 'p.ULT_COMPRA' },

	// Fiscal
	ncm: {
		rotulo: 'NCM', grupo: 'Fiscal', tipo: 'texto', normalizar: 'digitos', ajuda: 'Com ou sem pontos; "começa com 3208" pega o capítulo inteiro.',
		sql: '(SELECT cf.NCM FROM class_fiscal cf WHERE cf.CODIGO = p.CLASS_FISCAL)',
	},
	cest: { rotulo: 'CEST', grupo: 'Fiscal', tipo: 'texto', sql: 'p.CEST', semValor: "(p.CEST IS NULL OR TRIM(p.CEST) IN ('', '0'))" },
	origem: { rotulo: 'Origem da mercadoria', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: 'p.ORIGEM', semValor: "(p.ORIGEM IS NULL OR TRIM(p.ORIGEM) = '')" },
	produto_sem_gtin: { rotulo: 'Sem GTIN na NF-e', grupo: 'Fiscal', tipo: 'sn', sql: 'p.PRODUTO_SEM_GTIN' },
	cbenef: { rotulo: 'Código de benefício fiscal', grupo: 'Fiscal', tipo: 'texto', sql: 'p.CBENEF_PROD' },

	// Datas
	data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'p.DATA_CADASTRO' },
	data_recad: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'p.DATA_RECAD' },

	// Logística
	peso: { rotulo: 'Peso', grupo: 'Logística', tipo: 'numero', unidade: 'kg', sql: 'p.peso' },
	cm_cubico: { rotulo: 'Volume', grupo: 'Logística', tipo: 'numero', unidade: 'cm³', sql: 'p.cm_cubico' },
	volumes: { rotulo: 'Volumes', grupo: 'Logística', tipo: 'numero', sql: 'p.VOLUMES' },
	garantia: { rotulo: 'Garantia', grupo: 'Logística', tipo: 'numero', unidade: 'meses', sql: 'p.GARANTIA' },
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
	estoque: { rotulo: 'Estoque', grupo: 'Estoque', tipo: 'quantidade', padrao: true, dado: 'estoque', ordem: 'estoque' },
	ativo: { rotulo: 'Situação', grupo: 'Classificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

	descr_reduz: { rotulo: 'Descrição reduzida', grupo: 'Identificação', tipo: 'texto', dado: 'descr_reduz', ordem: false },
	num_original: { rotulo: 'Referência', grupo: 'Identificação', tipo: 'texto', dado: 'num_original', ordem: false },
	outro_cod: { rotulo: 'Outro código', grupo: 'Identificação', tipo: 'texto', sql: 'p.OUTRO_COD' },
	foto: { rotulo: 'Possui foto', grupo: 'Identificação', tipo: 'sn', sql: CAMPOS.foto.sql },
	tipo: {
		rotulo: 'Tipo', grupo: 'Classificação', tipo: 'texto',
		sql: `CASE p.TIPO ${Object.entries(TIPOS).map(([v, t]) => `WHEN ${Number(v)} THEN '${t}'`).join(' ')} WHEN 0 THEN '' ELSE CONCAT('Tipo ', p.TIPO) END`,
	},
	categoria: { rotulo: 'Categoria', grupo: 'Classificação', tipo: 'texto', dado: 'categoria_nome', ordem: false },
	estoque_min: { rotulo: 'Estoque mínimo', grupo: 'Estoque', tipo: 'quantidade', sql: 'p.ESTOQUE_MIN' },
	estoque_max: { rotulo: 'Estoque máximo', grupo: 'Estoque', tipo: 'quantidade', sql: 'p.ESTOQUE_MAX' },
	lote_economico: { rotulo: 'Lote econômico', grupo: 'Estoque', tipo: 'quantidade', sql: 'p.LOTE_ECONOMICO' },
	mov_saldo: { rotulo: 'Movimenta estoque', grupo: 'Estoque', tipo: 'sn', sql: 'p.MOV_SALDO' },
	contr_lote_serie: { rotulo: 'Controla lote/série', grupo: 'Estoque', tipo: 'sn', sql: 'p.CONTR_LOTE_SERIE' },
	ult_custo: { rotulo: 'Último custo', grupo: 'Preço e custo', tipo: 'moeda', sql: 'p.ULT_CUSTO', permissao: PERMISSAO_CUSTOS },
	custo_medio: { rotulo: 'Custo médio', grupo: 'Preço e custo', tipo: 'moeda', sql: 'p.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS },
	ult_fornecedor: {
		rotulo: 'Fornecedor da última compra', grupo: 'Compras', tipo: 'texto',
		sql: "(SELECT IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) FROM cad_forn f WHERE f.CODIGO = p.ULT_FORNECEDOR AND p.ULT_FORNECEDOR <> 0)",
	},
	ult_compra: { rotulo: 'Última compra', grupo: 'Compras', tipo: 'data', sql: "IF(p.ULT_COMPRA > '1900-01-01', DATE_FORMAT(p.ULT_COMPRA, '%Y-%m-%d'), NULL)" },
	ncm: { rotulo: 'NCM', grupo: 'Fiscal', tipo: 'texto', sql: CAMPOS.ncm.sql },
	cest: { rotulo: 'CEST', grupo: 'Fiscal', tipo: 'texto', sql: "NULLIF(NULLIF(TRIM(p.CEST), ''), '0')" },
	origem: { rotulo: 'Origem', grupo: 'Fiscal', tipo: 'texto', sql: 'p.ORIGEM' },
	produto_sem_gtin: { rotulo: 'Sem GTIN na NF-e', grupo: 'Fiscal', tipo: 'sn', sql: 'p.PRODUTO_SEM_GTIN' },
	data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: "IF(p.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(p.DATA_CADASTRO, '%Y-%m-%d'), NULL)" },
	data_recad: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: "IF(p.DATA_RECAD > '1900-01-01', DATE_FORMAT(p.DATA_RECAD, '%Y-%m-%d'), NULL)" },
	peso: { rotulo: 'Peso (kg)', grupo: 'Logística', tipo: 'quantidade', sql: 'p.peso' },
	cm_cubico: { rotulo: 'Volume (cm³)', grupo: 'Logística', tipo: 'quantidade', sql: 'p.cm_cubico' },
	volumes: { rotulo: 'Volumes', grupo: 'Logística', tipo: 'quantidade', sql: 'p.VOLUMES' },
	garantia: { rotulo: 'Garantia (meses)', grupo: 'Logística', tipo: 'numero', sql: 'p.GARANTIA' },
};

// Filtros prontos: exemplos e ponto de partida (podem ser abertos, ajustados e salvos com outro nome)
const ATALHOS = [
	{ nome: 'Abaixo do estoque mínimo', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'estoque', operador: 'abaixo_minimo' }] } },
	{ nome: 'Estoque negativo', definicao: { op: 'E', itens: [{ campo: 'estoque', operador: 'menor', valor: 0 }] } },
	{
		nome: 'Sem compra há mais de 180 dias',
		definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { op: 'OU', itens: [{ campo: 'ult_compra', operador: 'mais_de_dias', valor: 180 }, { campo: 'ult_compra', operador: 'vazio' }] }] },
	},
	{ nome: 'Sem código de barras', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'num_fabricante', operador: 'vazio' }] } },
	{ nome: 'Sem NCM', definicao: { op: 'E', itens: [{ campo: 'ncm', operador: 'vazio' }] } },
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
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

/** Campos do filtro avançado: os fixos + um por característica da engenharia. */
async function camposCompletos() {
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
	return { ...CAMPOS, ...extras };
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
	return { ...COLUNAS, ...extras };
}

/** (chave, campo) => o usuário pode usar o campo. */
async function permissaoDosCampos(req) {
	const custos = await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId);
	return (chave, campo) => !campo.permissao || (campo.permissao === PERMISSAO_CUSTOS && custos);
}

/** Opções das listas pequenas (a de fornecedor é buscada na tela). */
async function opcoes() {
	const [grupos, subgrupos, marcas, categorias, unidades, tipos, setores] = await Promise.all([
		consultar('SELECT CODIGO valor, TRIM(NOME) texto FROM cad_pgru ORDER BY NOME'),
		consultar(`SELECT CONCAT(s.COD_GRUPO, ':', s.CODIGO) valor, CONCAT(TRIM(g.NOME), ' › ', TRIM(s.DESCRICAO)) texto
			FROM subgrupos s JOIN cad_pgru g ON g.CODIGO = s.COD_GRUPO ORDER BY g.NOME, s.DESCRICAO`),
		consultar('SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM cad_pmar ORDER BY DESCRICAO'),
		consultar('SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM cad_categ ORDER BY DESCRICAO'),
		consultar("SELECT DISTINCT TRIM(SIGLA) valor, TRIM(SIGLA) texto FROM unid_prod WHERE PADR_SAI = 'S' AND TRIM(SIGLA) <> '' ORDER BY 1"),
		consultar('SELECT DISTINCT TIPO valor FROM cad_prod WHERE TIPO <> 0 ORDER BY TIPO'),
		consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PRINCIPAL}.setores ORDER BY NOME`).catch(() => []),
	]);
	return {
		grupo: grupos, subgrupo: subgrupos, marca: marcas, categoria: categorias, unidade: unidades,
		tipo: tipos.map((t) => ({ valor: t.valor, texto: TIPOS[t.valor] || `Tipo ${t.valor}` })),
		origem: Object.entries(ORIGENS).map(([valor, texto]) => ({ valor, texto })),
		estoque_setor: setores,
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
module.exports.COLUNAS = COLUNAS;
module.exports.camposCompletos = camposCompletos;
module.exports.colunasCompletas = colunasCompletas;
module.exports.permissaoDosCampos = permissaoDosCampos;
