const { catalogoPublico } = require('../../utils/filtro_avancado');
const filtrosPadrao = require('../../services/financeiro/dre_filtros_padrao');
const { sqlUso } = require('../../services/financeiro/dre_bloco_variavel');

/*
 * Filtro avançado e colunas da grid de Financeiro > Modelos de DRE (controllers/financeiro/dre_modelo.js).
 * A listagem usa o Sequelize sobre dre_modelo (apelido "dre_modelo", banco _financeiro); as subconsultas usam
 * dre_modelo.CODIGO. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const BLOCOS = (tipo) => `(SELECT COUNT(*) FROM dre_modelo_bloco b WHERE b.DRE_MODELO_ID = dre_modelo.CODIGO${tipo ? ` AND (b.TIPO = '${tipo}' OR (b.TIPO = 'misto' AND EXISTS (${NO_MISTO[tipo]()})))` : ''})`;
// Bloco misto entra na contagem de cada parte que ele usa
const NO_MISTO = {
	contas: () => 'SELECT 1 FROM dre_modelo_bloco_conta x WHERE x.BLOCO_ID = b.CODIGO',
	variavel: () => `SELECT 1 FROM ${sqlUso()} x WHERE x.BLOCO_ID = b.CODIGO`,
	formula: () => 'SELECT 1 FROM dre_modelo_bloco_formula x WHERE x.BLOCO_ID = b.CODIGO',
};
const CONTAS = '(SELECT COUNT(DISTINCT c.PLANO_ID) FROM dre_modelo_bloco_conta c JOIN dre_modelo_bloco b ON b.CODIGO = c.BLOCO_ID WHERE b.DRE_MODELO_ID = dre_modelo.CODIGO)';
const VARIAVEIS = () => `(SELECT GROUP_CONCAT(DISTINCT v.NOME ORDER BY b.ORDEM SEPARATOR ', ') FROM dre_modelo_bloco b JOIN ${sqlUso()} u ON u.BLOCO_ID = b.CODIGO JOIN dre_variavel v ON v.CODIGO = u.VARIAVEL_ID WHERE b.DRE_MODELO_ID = dre_modelo.CODIGO)`;
const COM_VARIAVEL = (origem) => `IF(EXISTS (SELECT 1 FROM dre_modelo_bloco b JOIN ${sqlUso()} u ON u.BLOCO_ID = b.CODIGO JOIN dre_variavel v ON v.CODIGO = u.VARIAVEL_ID WHERE b.DRE_MODELO_ID = dre_modelo.CODIGO AND v.ORIGEM = '${origem}'), 'S', 'N')`;
const BASE = "(SELECT b.NOME FROM dre_modelo_bloco b WHERE b.DRE_MODELO_ID = dre_modelo.CODIGO AND b.BASE_PERCENTUAL = 'S' LIMIT 1)";
// Filtros padrão no DRE (script_dre_modelo_filtros.sql): só entram no catálogo quando a base tem as colunas
const COM_FILTRO = (coluna) => `IF(TRIM(IFNULL(dre_modelo.${coluna}, '')) <> '', 'S', 'N')`;
const QTD_FILTRO = (coluna) => `IF(TRIM(IFNULL(dre_modelo.${coluna}, '')) = '', 0, LENGTH(dre_modelo.${coluna}) - LENGTH(REPLACE(dre_modelo.${coluna}, ',', '')) + 1)`;
const RESUMO_FILTROS = `TRIM(BOTH ' · ' FROM CONCAT_WS(' · ',
	IF(${QTD_FILTRO('FILTRO_EMPRESAS')} > 0, CONCAT(${QTD_FILTRO('FILTRO_EMPRESAS')}, ' empresa(s)'), NULL),
	IF(${QTD_FILTRO('FILTRO_PROJETOS')} > 0, CONCAT(${QTD_FILTRO('FILTRO_PROJETOS')}, ' projeto(s)'), NULL),
	IF(${QTD_FILTRO('FILTRO_CENTROS_CUSTO')} > 0, CONCAT(${QTD_FILTRO('FILTRO_CENTROS_CUSTO')}, ' centro(s) de custo'), NULL)))`;

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		nome: { rotulo: 'Nome do modelo', grupo: 'Identificação', tipo: 'texto', sql: 'dre_modelo.NOME' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'dre_modelo.CODIGO' },
		descricao: { rotulo: 'Descrição / finalidade', grupo: 'Identificação', tipo: 'texto', sql: "IFNULL(dre_modelo.DESCRICAO, '')" },
		ativo: { rotulo: 'Cadastro ativo', grupo: 'Identificação', tipo: 'sn', sql: 'dre_modelo.ATIVO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'DATE(dre_modelo.DATA_CADASTRO)' },
		blocos: { rotulo: 'Quantidade de blocos', grupo: 'Estrutura', tipo: 'numero', sql: BLOCOS() },
		blocos_contas: { rotulo: 'Blocos com contas', grupo: 'Estrutura', tipo: 'numero', sql: BLOCOS('contas') },
		blocos_variavel: { rotulo: 'Blocos com variáveis', grupo: 'Estrutura', tipo: 'numero', sql: BLOCOS('variavel') },
		blocos_formula: { rotulo: 'Blocos com fórmula', grupo: 'Estrutura', tipo: 'numero', sql: BLOCOS('formula') },
		contas: { rotulo: 'Quantidade de contas do plano', grupo: 'Estrutura', tipo: 'numero', sql: CONTAS },
		usa_calculada: { rotulo: 'Usa variável calculada pelo sistema (CMV)', grupo: 'Variáveis', tipo: 'sn', sql: COM_VARIAVEL('C') },
		usa_digitada: { rotulo: 'Usa variável digitada no DRE', grupo: 'Variáveis', tipo: 'sn', sql: COM_VARIAVEL('D') },
		com_base: { rotulo: 'Base do % definida', grupo: 'Estrutura', tipo: 'sn', sql: `IF(${BASE} IS NULL, 'N', 'S')` },
		...(filtrosPadrao.colunasConhecidas() ? {
			filtro_empresas: { rotulo: 'Tem empresas no filtro padrão', grupo: 'Filtros padrão no DRE', tipo: 'sn', sql: COM_FILTRO('FILTRO_EMPRESAS') },
			filtro_projetos: { rotulo: 'Tem projetos no filtro padrão', grupo: 'Filtros padrão no DRE', tipo: 'sn', sql: COM_FILTRO('FILTRO_PROJETOS') },
			filtro_centros_custo: { rotulo: 'Tem centros de custo no filtro padrão', grupo: 'Filtros padrão no DRE', tipo: 'sn', sql: COM_FILTRO('FILTRO_CENTROS_CUSTO') },
		} : {}),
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
		variaveis: { rotulo: 'Variáveis usadas', grupo: 'Variáveis', tipo: 'texto', padrao: true, sql: VARIAVEIS() },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		contas: { rotulo: 'Contas do plano', grupo: 'Estrutura', tipo: 'contagem', sql: CONTAS },
		base: { rotulo: 'Base do %', grupo: 'Estrutura', tipo: 'texto', sql: BASE },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', dado: 'descricao', ordem: 'descricao' },
		...(filtrosPadrao.colunasConhecidas() ? {
			filtros_padrao: { rotulo: 'Filtros padrão no DRE', grupo: 'Filtros padrão no DRE', tipo: 'texto', sql: `NULLIF(${RESUMO_FILTROS}, '')` },
		} : {}),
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
