const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > Plano contábil Receita Federal
 * (controllers/contabil/plano_contabil_receita.js). A listagem usa principal.plano_contabil_receita com o apelido "r"
 * e a conta superior (CONTA_SUPERIOR, pelo código) em "sup". É o plano de contas referencial da Receita Federal
 * (713 contas, o mesmo catálogo em todas as bases), só para consulta: o vínculo com a empresa é a conta da Receita
 * escolhida em cada conta do plano financeiro (plano_financeiro.RECEITA_ID). Mantenha CAMPOS e COLUNAS alinhados.
 */

const TIPOS = { A: 'Analítica', S: 'Sintética' };
// Natureza da conta no plano referencial (código da Receita)
const NATUREZAS = { 1: 'Ativo', 2: 'Passivo', 3: 'Patrimônio líquido', 4: 'Resultado' };

const COD = 'TRIM(r.CODIGO)';
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const SQL = {
	COD,
	// Contas logo abaixo e em todos os níveis abaixo (pelo começo do código)
	SUBCONTAS: `(SELECT COUNT(*) FROM plano_contabil_receita f WHERE f.CODIGO LIKE CONCAT(${COD}, '.%'))`,
	TEM_SUBCONTAS: `IF(EXISTS (SELECT 1 FROM plano_contabil_receita f WHERE f.CODIGO LIKE CONCAT(${COD}, '.%')), 'S', 'N')`,
	// Contas do plano financeiro ligadas (RECEITA_ID; 0 e nulo = sem ligação)
	QTD_FINANCEIRO: '(SELECT COUNT(*) FROM plano_financeiro pf WHERE pf.RECEITA_ID = r.ID)',
	LIGADA_FINANCEIRO: "IF(EXISTS (SELECT 1 FROM plano_financeiro pf WHERE pf.RECEITA_ID = r.ID), 'S', 'N')",
	FINANCEIRO: `(SELECT GROUP_CONCAT(CONCAT(TRIM(pf.COD_CONTABIL), ' ', TRIM(pf.NOME)) ORDER BY pf.COD_CONTABIL SEPARATOR '; ')
		FROM plano_financeiro pf WHERE pf.RECEITA_ID = r.ID)`,
	TEM_ORIENTACOES: "IF(TRIM(COALESCE(r.ORIENTACOES, '')) <> '', 'S', 'N')",
};

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Código da conta', grupo: 'Identificação', tipo: 'texto', sql: COD },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'r.DESCRICAO' },
		orientacoes: { rotulo: 'Orientações da Receita', grupo: 'Identificação', tipo: 'texto', sql: "COALESCE(r.ORIENTACOES, '')" },
		tem_orientacoes: { rotulo: 'Tem orientações', grupo: 'Identificação', tipo: 'sn', sql: SQL.TEM_ORIENTACOES },
		tipo: { rotulo: 'Sintética ou analítica', grupo: 'Classificação', tipo: 'lista', valorTexto: true, sql: 'r.TIPO' },
		natureza: { rotulo: 'Natureza', grupo: 'Classificação', tipo: 'lista', valorTexto: true, sql: 'CAST(r.NATUREZA AS CHAR)' },
		nivel: { rotulo: 'Nível (1 = grupo)', grupo: 'Estrutura', tipo: 'numero', sql: 'r.NIVEL' },
		conta_superior: { rotulo: 'Código da conta superior', grupo: 'Estrutura', tipo: 'texto', sql: "NULLIF(TRIM(r.CONTA_SUPERIOR), '')" },
		tem_subcontas: { rotulo: 'Tem subcontas', grupo: 'Estrutura', tipo: 'sn', sql: SQL.TEM_SUBCONTAS },
		ligada_financeiro: { rotulo: 'Ligada a conta do plano financeiro', grupo: 'Plano financeiro', tipo: 'sn', sql: SQL.LIGADA_FINANCEIRO },
		qtd_financeiro: { rotulo: 'Contas do plano financeiro ligadas (quantidade)', grupo: 'Plano financeiro', tipo: 'numero', sql: SQL.QTD_FINANCEIRO },
		dt_ini: { rotulo: 'Início da validade', grupo: 'Validade', tipo: 'data', sql: dataSql('r.DT_INI') },
		dt_fim: { rotulo: 'Fim da validade', grupo: 'Validade', tipo: 'data', sql: dataSql('r.DT_FIM') },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): conta (código e descrição com o recuo do nível,
 * sintética em destaque), tipo e natureza (selos) e contagem. Subcontas e plano financeiro ligado só são calculados
 * quando a coluna é escolhida (sql).
 */
function colunas() {
	return {
		conta: { rotulo: 'Conta', grupo: 'Identificação', tipo: 'conta', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		tipo: { rotulo: 'Sintética/analítica', grupo: 'Classificação', tipo: 'tipo', padrao: true, dado: 'tipo', ordem: 'tipo' },
		natureza: { rotulo: 'Natureza', grupo: 'Classificação', tipo: 'natureza', padrao: true, dado: 'natureza', ordem: 'natureza' },
		plano_financeiro: { rotulo: 'Plano financeiro ligado', grupo: 'Plano financeiro', tipo: 'texto', padrao: true, sql: SQL.FINANCEIRO },
		qtd_financeiro: { rotulo: 'Contas ligadas', grupo: 'Plano financeiro', tipo: 'contagem', sql: SQL.QTD_FINANCEIRO },
		superior: { rotulo: 'Conta superior', grupo: 'Estrutura', tipo: 'texto', dado: 'superior_texto', ordem: 'superior' },
		nivel: { rotulo: 'Nível', grupo: 'Estrutura', tipo: 'numero', dado: 'nivel', ordem: 'nivel' },
		subcontas: { rotulo: 'Subcontas', grupo: 'Estrutura', tipo: 'contagem', sql: SQL.SUBCONTAS },
		orientacoes: { rotulo: 'Orientações', grupo: 'Identificação', tipo: 'texto', dado: 'orientacoes_resumo' },
		dt_ini: { rotulo: 'Início da validade', grupo: 'Validade', tipo: 'data', dado: 'dt_ini', ordem: 'dt_ini' },
		dt_fim: { rotulo: 'Fim da validade', grupo: 'Validade', tipo: 'data', dado: 'dt_fim', ordem: 'dt_fim' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Contas analíticas (podem ser ligadas ao plano financeiro)', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Ligadas ao plano financeiro', definicao: { op: 'E', itens: [{ campo: 'ligada_financeiro', operador: 'sim' }] } },
	{ nome: 'Resultado analíticas sem ligação', definicao: { op: 'E', itens: [{ campo: 'natureza', operador: 'em', valor: ['4'] }, { campo: 'tipo', operador: 'em', valor: ['A'] }, { campo: 'ligada_financeiro', operador: 'nao' }] } },
	{ nome: 'Grupos (contas sintéticas)', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['S'] }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /plano_contabil_receita/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = { tipo: lista(TIPOS), natureza: lista(NATUREZAS) };
		const campos_ = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: campos_, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do plano contábil da Receita Federal:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { TIPOS, NATUREZAS, SQL, campos, colunas, permitido, catalogo, dataSql };
