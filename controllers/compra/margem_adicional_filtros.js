const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Compras / Estoque > Custos e preços > Margens adicionais
 * (controllers/compra/margem_adicional.js). A listagem é SQL sobre comp_margem (banco público, apelido
 * "comp_margem"). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 *
 * Usos da margem: margem_prod (margem própria de um produto numa tabela de preços), margem_grade (o mesmo por
 * grade) e principal.margem_mvto_prod (margens gravadas nos movimentos de produtos, como faturamentos).
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const TIPOS = { O: 'Outro', C: 'Comissões', I: 'Impostos', T: 'Taxas' };
const DESPESAS = { F: 'Fixa', V: 'Variável' };

const QTD_PRODUTOS = '(SELECT COUNT(DISTINCT mp.PRODUTO) FROM margem_prod mp WHERE mp.MARGEM = comp_margem.CODIGO)';
const QTD_GRADES = '(SELECT COUNT(DISTINCT mg.GRADE) FROM margem_grade mg WHERE mg.MARGEM = comp_margem.CODIGO)';
const QTD_MOVIMENTOS = () => `(SELECT COUNT(*) FROM ${PRINCIPAL()}.margem_mvto_prod mm WHERE mm.MARGEM = comp_margem.CODIGO)`;
const EM_USO = () => `IF(EXISTS (SELECT 1 FROM margem_prod mp WHERE mp.MARGEM = comp_margem.CODIGO)
	OR EXISTS (SELECT 1 FROM margem_grade mg WHERE mg.MARGEM = comp_margem.CODIGO)
	OR EXISTS (SELECT 1 FROM ${PRINCIPAL()}.margem_mvto_prod mm WHERE mm.MARGEM = comp_margem.CODIGO), 'S', 'N')`;

/*
 * Situação: a coluna ATIVO vem de scripts_banco/script_margens_niveis.sql. Até o script ser aplicado no banco
 * da empresa, toda margem conta como ativa (ver temAtivo() no controller).
 */
const ATIVO = (temAtivo = true) => (temAtivo ? 'comp_margem.ATIVO' : "'S'");

/** Campos do filtro avançado. */
function campos(temAtivo = true) {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'comp_margem.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'comp_margem.DESCRICAO' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'comp_margem.TIPO' },
		despesa: { rotulo: 'Despesa', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'comp_margem.DESPESA' },
		perc: { rotulo: 'Percentual (%)', grupo: 'Identificação', tipo: 'numero', sql: 'comp_margem.PERC' },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: ATIVO(temAtivo) },

		// Uso
		qtd_produtos: { rotulo: 'Quantidade de produtos com margem própria', grupo: 'Uso', tipo: 'numero', sql: QTD_PRODUTOS },
		qtd_grades: { rotulo: 'Quantidade de grades com margem própria', grupo: 'Uso', tipo: 'numero', sql: QTD_GRADES },
		qtd_movimentos: { rotulo: 'Quantidade de itens de faturamentos e movimentos', grupo: 'Uso', tipo: 'numero', sql: QTD_MOVIMENTOS() },
		em_uso: { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: EM_USO() },
	};
}

/*
 * Colunas da grid: as padrão são Margem (fixa: descrição + tipo), Despesa, Percentual, Produtos, Código e Situação.
 * Tipos próprios da tela (desenhados no front): margem, despesa, percentual e situacao.
 */
function colunas() {
	return {
		descricao: { rotulo: 'Margem', grupo: 'Identificação', tipo: 'margem', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		despesa: { rotulo: 'Despesa', grupo: 'Identificação', tipo: 'despesa', padrao: true, dado: 'despesa', ordem: 'despesa' },
		perc: { rotulo: 'Percentual', grupo: 'Identificação', tipo: 'percentual', padrao: true, dado: 'perc', ordem: 'perc' },
		qtd_produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_produtos', ordem: 'qtd_produtos' },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'tipo_margem', dado: 'tipo', ordem: 'tipo' },
		qtd_grades: { rotulo: 'Grades', grupo: 'Uso', tipo: 'numero', sql: QTD_GRADES },
		qtd_movimentos: { rotulo: 'Itens de faturamentos', grupo: 'Uso', tipo: 'numero', sql: QTD_MOVIMENTOS() },
		em_uso: { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: EM_USO() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Ligadas a produtos ou grades', definicao: { op: 'OU', itens: [{ campo: 'qtd_produtos', operador: 'maior', valor: 0 }, { campo: 'qtd_grades', operador: 'maior', valor: 0 }] } },
	{ nome: 'Despesas fixas', definicao: { op: 'E', itens: [{ campo: 'despesa', operador: 'em', valor: ['F'] }] } },
	{ nome: 'Inativas', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
];

const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /margem_adicional/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const listas = { tipo: opcoes(TIPOS), despesa: opcoes(DESPESAS) };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de margens adicionais:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATIVO, TIPOS, DESPESAS, QTD_PRODUTOS, QTD_GRADES, QTD_MOVIMENTOS };
