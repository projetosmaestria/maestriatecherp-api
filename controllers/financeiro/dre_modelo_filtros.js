const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Financeiro > Modelos de DRE (controllers/financeiro/dre_modelo.js).
 * A listagem usa o Sequelize sobre dre_modelo (apelido "dre_modelo", banco _financeiro); as subconsultas usam
 * dre_modelo.CODIGO. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const BLOCOS = (tipo) => `(SELECT COUNT(*) FROM dre_modelo_bloco b WHERE b.DRE_MODELO_ID = dre_modelo.CODIGO${tipo ? ` AND b.TIPO = '${tipo}'` : ''})`;
const CONTAS = '(SELECT COUNT(DISTINCT c.PLANO_ID) FROM dre_modelo_bloco_conta c JOIN dre_modelo_bloco b ON b.CODIGO = c.BLOCO_ID WHERE b.DRE_MODELO_ID = dre_modelo.CODIGO)';
const VARIAVEIS = "(SELECT GROUP_CONCAT(DISTINCT v.NOME ORDER BY b.ORDEM SEPARATOR ', ') FROM dre_modelo_bloco b JOIN dre_variavel v ON v.CODIGO = b.VARIAVEL_ID WHERE b.DRE_MODELO_ID = dre_modelo.CODIGO)";
const COM_VARIAVEL = (origem) => `IF(EXISTS (SELECT 1 FROM dre_modelo_bloco b JOIN dre_variavel v ON v.CODIGO = b.VARIAVEL_ID WHERE b.DRE_MODELO_ID = dre_modelo.CODIGO AND v.ORIGEM = '${origem}'), 'S', 'N')`;
const BASE = "(SELECT b.NOME FROM dre_modelo_bloco b WHERE b.DRE_MODELO_ID = dre_modelo.CODIGO AND b.BASE_PERCENTUAL = 'S' LIMIT 1)";

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		nome: { rotulo: 'Nome do modelo', grupo: 'Identificação', tipo: 'texto', sql: 'dre_modelo.NOME' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'dre_modelo.CODIGO' },
		descricao: { rotulo: 'Descrição / finalidade', grupo: 'Identificação', tipo: 'texto', sql: "IFNULL(dre_modelo.DESCRICAO, '')" },
		ativo: { rotulo: 'Cadastro ativo', grupo: 'Identificação', tipo: 'sn', sql: 'dre_modelo.ATIVO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'DATE(dre_modelo.DATA_CADASTRO)' },
		blocos: { rotulo: 'Quantidade de blocos', grupo: 'Estrutura', tipo: 'numero', sql: BLOCOS() },
		blocos_contas: { rotulo: 'Blocos de contas', grupo: 'Estrutura', tipo: 'numero', sql: BLOCOS('contas') },
		blocos_formula: { rotulo: 'Blocos de fórmula', grupo: 'Estrutura', tipo: 'numero', sql: BLOCOS('formula') },
		contas: { rotulo: 'Quantidade de contas do plano', grupo: 'Estrutura', tipo: 'numero', sql: CONTAS },
		usa_calculada: { rotulo: 'Usa variável calculada pelo sistema (CMV)', grupo: 'Variáveis', tipo: 'sn', sql: COM_VARIAVEL('C') },
		usa_digitada: { rotulo: 'Usa variável digitada no DRE', grupo: 'Variáveis', tipo: 'sn', sql: COM_VARIAVEL('D') },
		com_base: { rotulo: 'Base do % definida', grupo: 'Estrutura', tipo: 'sn', sql: `IF(${BASE} IS NULL, 'N', 'S')` },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, modelo (nome com a descrição) e situacao.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Modelo', grupo: 'Identificação', tipo: 'modelo', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		blocos: { rotulo: 'Blocos', grupo: 'Estrutura', tipo: 'contagem', padrao: true, sql: BLOCOS() },
		variaveis: { rotulo: 'Variáveis usadas', grupo: 'Variáveis', tipo: 'texto', padrao: true, sql: VARIAVEIS },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		contas: { rotulo: 'Contas do plano', grupo: 'Estrutura', tipo: 'contagem', sql: CONTAS },
		base: { rotulo: 'Base do %', grupo: 'Estrutura', tipo: 'texto', sql: BASE },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', dado: 'descricao', ordem: 'descricao' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Usam o CMV calculado', definicao: { op: 'E', itens: [{ campo: 'usa_calculada', operador: 'sim' }] } },
	{ nome: 'Com variáveis digitadas', definicao: { op: 'E', itens: [{ campo: 'usa_digitada', operador: 'sim' }] } },
	{ nome: 'Sem base do % definida', definicao: { op: 'E', itens: [{ campo: 'com_base', operador: 'nao' }] } },
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /dre_modelo/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de modelos de DRE:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
