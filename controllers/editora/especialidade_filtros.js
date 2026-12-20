const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Editora > Cadastro > Especialidades (controllers/editora/especialidade.js).
 * A listagem usa publico.especialidades com o apelido "e"; os clientes ficam em cliente_especialidade e os produtos em
 * produto_especialidade (as duas com chave estrangeira para especialidades.ID).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const CLIENTES = '(SELECT COUNT(*) FROM cliente_especialidade ce WHERE ce.ESPECIALIDADE_ID = e.ID)';
const PRODUTOS = '(SELECT COUNT(*) FROM produto_especialidade pe WHERE pe.ESPECIALIDADE_ID = e.ID)';
const EM_USO = `IF(EXISTS (SELECT 1 FROM cliente_especialidade ce WHERE ce.ESPECIALIDADE_ID = e.ID)
	OR EXISTS (SELECT 1 FROM produto_especialidade pe WHERE pe.ESPECIALIDADE_ID = e.ID), 'S', 'N')`;

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'e.DESCRICAO' },
		especificacao: { rotulo: 'Especificação', grupo: 'Identificação', tipo: 'texto', sql: "IFNULL(e.ESPECIFICACAO, '')" },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'e.ID' },
		clientes: { rotulo: 'Clientes com a especialidade', grupo: 'Uso', tipo: 'numero', sql: CLIENTES },
		produtos: { rotulo: 'Produtos com a especialidade', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS },
		em_uso: { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: EM_USO },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): especialidade (descrição em destaque com a especificação
 * abaixo), codigo e contagem ("Nenhum" quando zero). A coluna Especificação separada é opcional (serve para ordenar por ela).
 */
function colunas() {
	return {
		descricao: { rotulo: 'Especialidade', grupo: 'Identificação', tipo: 'especialidade', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		especificacao: { rotulo: 'Especificação', grupo: 'Identificação', tipo: 'texto', dado: 'especificacao', ordem: 'especificacao' },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		clientes: { rotulo: 'Clientes', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_clientes', ordem: 'clientes' },
		produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_produtos', ordem: 'produtos' },
		em_uso: { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: EM_USO },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Com clientes', definicao: { op: 'E', itens: [{ campo: 'clientes', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com produtos', definicao: { op: 'E', itens: [{ campo: 'produtos', operador: 'maior', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /especialidade/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de especialidades:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, CLIENTES, PRODUTOS };
