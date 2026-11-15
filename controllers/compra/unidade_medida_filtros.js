const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Produtos > Unidades de medida
 * (controllers/compra/unidade_medida.js). A listagem usa o Sequelize sobre cad_unid (apelido "cad_unid").
 * Produtos e grades ligam pela unidade (unid_prod.CODUNID / unid_grade.CODUNID) e guardam uma cópia da sigla e da
 * descrição. Mantenha CAMPOS e COLUNAS alinhados. A unidade do XKEY PDV fica fora (técnica).
 */

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const PRODUTOS = '(SELECT COUNT(DISTINCT u.PRODUTO) FROM unid_prod u WHERE u.CODUNID = cad_unid.CODIGO)';
const PRODUTOS_ATIVOS = "(SELECT COUNT(DISTINCT u.PRODUTO) FROM unid_prod u JOIN cad_prod p ON p.CODIGO = u.PRODUTO WHERE u.CODUNID = cad_unid.CODIGO AND COALESCE(p.ATIVO, 'S') <> 'N')";
const GRADES = '(SELECT COUNT(DISTINCT g.GRADE) FROM unid_grade g WHERE g.CODUNID = cad_unid.CODIGO)';
const SEM_USO = "IF(NOT EXISTS (SELECT 1 FROM unid_prod u WHERE u.CODUNID = cad_unid.CODIGO) AND NOT EXISTS (SELECT 1 FROM unid_grade g WHERE g.CODUNID = cad_unid.CODIGO), 'S', 'N')";
// Tipos de medida do CT-e (lista do cadastro do desktop, CadUnidadeMedida.dfm)
const TIPOS_MEDIDA = ['PESO BRUTO', 'PESO DECLARADO', 'PESO CUBADO', 'PESO AFORADO', 'PESO AFERIDO', 'PESO BASE DE CÁLCULO', 'LITRAGEM', 'CAIXAS', 'METRO QUADRADO', 'METRO CUBICO'];

/** Campos do filtro avançado. */
function campos() {
	return {
		sigla: { rotulo: 'Sigla', grupo: 'Identificação', tipo: 'texto', sql: 'TRIM(cad_unid.SIGLA)' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'cad_unid.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_unid.CODIGO' },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: "COALESCE(cad_unid.ATIVO, 'S')" },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('cad_unid.DATA_CADASTRO') },
		sigla_tributaria: { rotulo: 'Sigla tributária', grupo: 'Fiscal', tipo: 'texto', sql: "NULLIF(TRIM(cad_unid.SIGLA_UNIDADE_TRIBUTARIA), '')" },
		descricao_tributaria: { rotulo: 'Descrição tributária', grupo: 'Fiscal', tipo: 'texto', sql: "NULLIF(TRIM(cad_unid.DESCRICAO_UNIDADE_TRIBUTARIA), '')" },
		tipo_medida: { rotulo: 'Tipo de medida (CT-e)', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: 'TRIM(cad_unid.TIPO_MEDIDA)', semValor: "(TRIM(cad_unid.TIPO_MEDIDA) = '')" },
		balanca: { rotulo: 'Usa balança (PDV)', grupo: 'Balança', tipo: 'sn', sql: "COALESCE(cad_unid.UTILIZA_BALANCA, 'N')" },
		unidade_balanca: { rotulo: 'Venda na balança', grupo: 'Balança', tipo: 'lista', valorTexto: true, sql: "COALESCE(cad_unid.UNIDADE_BALANCA, 'tpvPeso')" },
		produtos: { rotulo: 'Produtos com a unidade', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS },
		produtos_ativos: { rotulo: 'Produtos ativos com a unidade', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS_ATIVOS },
		grades: { rotulo: 'Grades com a unidade', grupo: 'Uso', tipo: 'numero', sql: GRADES },
		sem_uso: { rotulo: 'Sem uso (nenhum produto nem grade)', grupo: 'Uso', tipo: 'sn', sql: SEM_USO },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front):
 * sigla, unidade, contagem ("Nenhum" quando zero) e situacao.
 */
function colunas() {
	return {
		sigla: { rotulo: 'Sigla', grupo: 'Identificação', tipo: 'sigla', padrao: true, dado: 'sigla', ordem: 'sigla' },
		descricao: { rotulo: 'Unidade', grupo: 'Identificação', tipo: 'unidade', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_produtos', ordem: 'qtd_produtos' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		grades: { rotulo: 'Grades', grupo: 'Uso', tipo: 'contagem', dado: 'qtd_grades', ordem: 'qtd_grades' },
		sigla_tributaria: { rotulo: 'Sigla tributária', grupo: 'Fiscal', tipo: 'texto', sql: "NULLIF(TRIM(cad_unid.SIGLA_UNIDADE_TRIBUTARIA), '')" },
		tipo_medida: { rotulo: 'Tipo de medida (CT-e)', grupo: 'Fiscal', tipo: 'texto', sql: "NULLIF(TRIM(cad_unid.TIPO_MEDIDA), '')" },
		balanca: { rotulo: 'Balança', grupo: 'Balança', tipo: 'sn', sql: "COALESCE(cad_unid.UTILIZA_BALANCA, 'N')" },
		produtos_ativos: { rotulo: 'Produtos ativos', grupo: 'Uso', tipo: 'contagem', sql: PRODUTOS_ATIVOS },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('cad_unid.DATA_CADASTRO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem uso (nenhum produto nem grade)', definicao: { op: 'E', itens: [{ campo: 'sem_uso', operador: 'sim' }] } },
	{ nome: 'Inativas com produtos ativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }, { campo: 'produtos_ativos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Usam balança', definicao: { op: 'E', itens: [{ campo: 'balanca', operador: 'sim' }] } },
	{ nome: 'Sem tipo de medida (CT-e)', definicao: { op: 'E', itens: [{ campo: 'tipo_medida', operador: 'vazio' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /unidade_medida/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			tipo_medida: TIPOS_MEDIDA.map((t) => ({ valor: t, texto: t })),
			unidade_balanca: [{ valor: 'tpvPeso', texto: 'Por peso' }, { valor: 'tpvUnidade', texto: 'Por unidade' }],
		};
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de unidades de medida:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS, PRODUTOS, GRADES, TIPOS_MEDIDA };
