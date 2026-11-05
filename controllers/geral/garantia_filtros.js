const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Garantias (controllers/geral/garantia.js).
 * A listagem usa o Sequelize sobre garantia (apelido "garantia"); as subconsultas usam garantia.ID.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

// Usos da garantia (cad_prod e grades guardam NULL para "sem garantia")
const PRODUTOS = () => '(SELECT COUNT(*) FROM cad_prod p WHERE p.GARANTIA_ID = garantia.ID)';
const GRADES = () => '(SELECT COUNT(*) FROM grades g WHERE g.GARANTIA_ID = garantia.ID)';

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'garantia.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'garantia.ID' },
		produtos: { rotulo: 'Produtos com a garantia', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS() },
		grades: { rotulo: 'Grades com a garantia', grupo: 'Uso', tipo: 'numero', sql: GRADES() },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, garantia e contagem ("Nenhum" quando zero).
 * As contagens de uso não são padrão: só entram na consulta quando o usuário as escolhe.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Garantia', grupo: 'Identificação', tipo: 'garantia', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'contagem', sql: PRODUTOS() },
		grades: { rotulo: 'Grades', grupo: 'Uso', tipo: 'contagem', sql: GRADES() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem uso em produtos', definicao: { op: 'E', itens: [{ campo: 'produtos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Usadas em produtos', definicao: { op: 'E', itens: [{ campo: 'produtos', operador: 'maior', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /garantia/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de garantias:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
