const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Produtos > Categorias (controllers/geral/categoria.js).
 * A listagem usa o Sequelize sobre cad_categ (apelido "cad_categ"); as subconsultas usam cad_categ.CODIGO.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro. O código da AnyMarket e o da Wapstore ficam fora.
 */

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
// Uso da categoria (sem chave estrangeira: o desktop grava 0 para "sem categoria")
const PRODUTOS = '(SELECT COUNT(*) FROM cad_prod p WHERE p.CATEGORIA = cad_categ.CODIGO)';
const PRODUTOS_ATIVOS = "(SELECT COUNT(*) FROM cad_prod p WHERE p.CATEGORIA = cad_categ.CODIGO AND COALESCE(p.ATIVO, 'S') <> 'N')";
const GRUPOS = '(SELECT COUNT(*) FROM cad_pgru g WHERE g.CATEGORIA_PRODUTO_ID = cad_categ.CODIGO)';
const GRADES = '(SELECT COUNT(*) FROM grades g WHERE g.CATEGORIA = cad_categ.CODIGO)';
const SEM_USO = `IF(NOT EXISTS (SELECT 1 FROM cad_prod p WHERE p.CATEGORIA = cad_categ.CODIGO) AND NOT EXISTS (SELECT 1 FROM grades g WHERE g.CATEGORIA = cad_categ.CODIGO)
	AND NOT EXISTS (SELECT 1 FROM cad_pgru g WHERE g.CATEGORIA_PRODUTO_ID = cad_categ.CODIGO), 'S', 'N')`;

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'cad_categ.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_categ.CODIGO' },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: "COALESCE(cad_categ.ATIVO, 'S')" },
		no_site: { rotulo: 'Enviada ao site (integrações)', grupo: 'Identificação', tipo: 'sn', sql: 'cad_categ.NO_SITE' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('cad_categ.DATA_CADASTRO') },
		produtos: { rotulo: 'Produtos da categoria', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS },
		produtos_ativos: { rotulo: 'Produtos ativos da categoria', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS_ATIVOS },
		grupos: { rotulo: 'Grupos da categoria', grupo: 'Uso', tipo: 'numero', sql: GRUPOS },
		grades: { rotulo: 'Grades da categoria', grupo: 'Uso', tipo: 'numero', sql: GRADES },
		sem_uso: { rotulo: 'Sem uso (nenhum produto, grupo nem grade)', grupo: 'Uso', tipo: 'sn', sql: SEM_USO },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front):
 * codigo, categoria, contagem ("Nenhum" quando zero) e situacao.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Categoria', grupo: 'Identificação', tipo: 'categoria', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_produtos', ordem: 'qtd_produtos' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		grupos: { rotulo: 'Grupos', grupo: 'Uso', tipo: 'contagem', sql: GRUPOS },
		grades: { rotulo: 'Grades', grupo: 'Uso', tipo: 'contagem', sql: GRADES },
		produtos_ativos: { rotulo: 'Produtos ativos', grupo: 'Uso', tipo: 'contagem', sql: PRODUTOS_ATIVOS },
		no_site: { rotulo: 'Site', grupo: 'Identificação', tipo: 'sn', sql: 'cad_categ.NO_SITE' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('cad_categ.DATA_CADASTRO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem uso (nenhum produto, grupo nem grade)', definicao: { op: 'E', itens: [{ campo: 'sem_uso', operador: 'sim' }] } },
	{ nome: 'Inativas com produtos ativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }, { campo: 'produtos_ativos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem grupos ligados', definicao: { op: 'E', itens: [{ campo: 'grupos', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /categoria/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de categorias:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS, PRODUTOS };
