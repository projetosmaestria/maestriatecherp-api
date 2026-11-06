const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Tributações > Tabela ANP (controllers/geral/tabela_anp.js).
 * A listagem consulta publico.cad_anp com o apelido "a". Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

// Produtos que usam o código ANP (o produto guarda o código, não o ID; índice em scripts_banco/script_tabela_anp_indices.sql)
const PRODUTOS = '(SELECT COUNT(*) FROM cad_prod p WHERE p.CODIGO_ANP = a.CODIGO_ANP)';
// Outras linhas com o mesmo código (bancos com a carga da tabela duplicada)
const REPETIDOS = '(SELECT COUNT(*) FROM cad_anp o WHERE o.CODIGO_ANP = a.CODIGO_ANP AND o.ID <> a.ID)';

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'a.DESCRICAO' },
		codigo_anp: { rotulo: 'Código ANP', grupo: 'Identificação', tipo: 'numero', sql: 'a.CODIGO_ANP' },
		indicador_origem_combustivel: { rotulo: 'Indicar origem do combustível', grupo: 'NF-e', tipo: 'sn', sql: "IFNULL(a.INDICADOR_ORIGEM_COMBUSTIVEL, 'S')" },
		produtos: { rotulo: 'Produtos com o código', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS },
		repetidos: { rotulo: 'Outras linhas com o mesmo código', grupo: 'Uso', tipo: 'numero', sql: REPETIDOS },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): codigo e contagem. */
function colunas() {
	return {
		codigo_anp: { rotulo: 'Código ANP', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo_anp', ordem: 'codigo_anp' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'item', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		indicador_origem_combustivel: { rotulo: 'Origem do combustível', grupo: 'NF-e', tipo: 'sn', padrao: true, dado: 'indicador_origem_combustivel' },
		produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: PRODUTOS },
		repetidos: { rotulo: 'Repetições do código', grupo: 'Uso', tipo: 'contagem', sql: REPETIDOS },
		id: { rotulo: 'ID', grupo: 'Identificação', tipo: 'numero', dado: 'id', ordem: 'id' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Usados em produtos', definicao: { op: 'E', itens: [{ campo: 'produtos', operador: 'maior', valor: '0' }] } },
	{ nome: 'Sem produtos', definicao: { op: 'E', itens: [{ campo: 'produtos', operador: 'igual', valor: '0' }] } },
	{ nome: 'Códigos repetidos', definicao: { op: 'E', itens: [{ campo: 'repetidos', operador: 'maior', valor: '0' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /tabela_anp/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da tabela ANP:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, PRODUTOS };
