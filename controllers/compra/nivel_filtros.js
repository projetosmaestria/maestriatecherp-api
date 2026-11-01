const { catalogoPublico } = require('../../utils/filtro_avancado');
const publico = require('../../databases/sq_publico');
const { QueryTypes } = require('sequelize');

/*
 * Filtro avançado e colunas da grid da listagem de Compras / Estoque > Custos e preços > Níveis de margem
 * (controllers/compra/nivel.js). A listagem é SQL sobre niveis (banco público, apelido "niveis").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 *
 * O produto guarda só a letra do nível (cad_prod.NIVEL e prod_tabprecos.NIVEL, 1 caractere = a primeira letra
 * da sigla); cada tabela de preços guarda o LBV padrão de cada nível em tab_precos_niveis (pelo código do nível).
 */

// Letra do nível como o produto grava (sigla vazia não casa com produto sem nível)
const LETRA = "IF(TRIM(niveis.SIGLA) <> '', LEFT(TRIM(niveis.SIGLA), 1), NULL)";
const QTD_PRODUTOS = `(SELECT COUNT(*) FROM cad_prod p WHERE p.NIVEL = ${LETRA})`;
const QTD_PRODUTOS_ATIVOS = `(SELECT COUNT(*) FROM cad_prod p WHERE p.NIVEL = ${LETRA} AND p.ATIVO = 'S')`;
const QTD_PRECOS = `(SELECT COUNT(*) FROM prod_tabprecos pt WHERE pt.NIVEL = ${LETRA})`;
const QTD_TABELAS = '(SELECT COUNT(*) FROM tab_precos_niveis tn WHERE tn.NIVEL = niveis.CODIGO)';
const LBV_MEDIO = '(SELECT ROUND(AVG(tn.LBV_PADRAO), 3) FROM tab_precos_niveis tn WHERE tn.NIVEL = niveis.CODIGO)';
const EM_USO = `IF(EXISTS (SELECT 1 FROM cad_prod p WHERE p.NIVEL = ${LETRA})
	OR EXISTS (SELECT 1 FROM prod_tabprecos pt WHERE pt.NIVEL = ${LETRA})
	OR EXISTS (SELECT 1 FROM tab_precos_niveis tn WHERE tn.NIVEL = niveis.CODIGO), 'S', 'N')`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'niveis.CODIGO' },
		sigla: { rotulo: 'Sigla', grupo: 'Identificação', tipo: 'texto', sql: 'niveis.SIGLA' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'niveis.DESCRICAO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: 'niveis.DATA_CADASTRO' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: 'niveis.ATIVO' },

		// Tabelas de preços
		tabela: {
			rotulo: 'Tem LBV na tabela de preços', grupo: 'Tabelas de preços', tipo: 'lista', sql: 'niveis.CODIGO',
			emLista: (p) => `EXISTS (SELECT 1 FROM tab_precos_niveis tn WHERE tn.NIVEL = niveis.CODIGO AND tn.TAB_PRECO IN (${p}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM tab_precos_niveis tn WHERE tn.NIVEL = niveis.CODIGO)`,
		},
		qtd_tabelas: { rotulo: 'Quantidade de tabelas com LBV', grupo: 'Tabelas de preços', tipo: 'numero', sql: QTD_TABELAS },
		lbv_medio: { rotulo: 'LBV padrão médio (%)', grupo: 'Tabelas de preços', tipo: 'numero', sql: LBV_MEDIO },

		// Uso
		qtd_produtos: { rotulo: 'Quantidade de produtos', grupo: 'Uso', tipo: 'numero', sql: QTD_PRODUTOS },
		qtd_produtos_ativos: { rotulo: 'Quantidade de produtos ativos', grupo: 'Uso', tipo: 'numero', sql: QTD_PRODUTOS_ATIVOS },
		qtd_precos: { rotulo: 'Quantidade de preços de produtos', grupo: 'Uso', tipo: 'numero', sql: QTD_PRECOS },
		em_uso: { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: EM_USO },
	};
}

/*
 * Colunas da grid: as padrão são Nível (fixa: sigla + descrição), Produtos, Tabelas com LBV, Código e Situação.
 * Tipos próprios da tela (desenhados no front): nivel, sigla e situacao.
 */
function colunas() {
	return {
		descricao: { rotulo: 'Nível', grupo: 'Identificação', tipo: 'nivel', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		sigla: { rotulo: 'Sigla', grupo: 'Identificação', tipo: 'sigla', padrao: true, dado: 'sigla', ordem: 'sigla' },
		qtd_produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_produtos', ordem: 'qtd_produtos' },
		qtd_tabelas: { rotulo: 'Tabelas com LBV', grupo: 'Tabelas de preços', tipo: 'numero', padrao: true, dado: 'qtd_tabelas', ordem: 'qtd_tabelas' },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		lbv_medio: { rotulo: 'LBV padrão médio (%)', grupo: 'Tabelas de preços', tipo: 'quantidade', sql: LBV_MEDIO },
		qtd_produtos_ativos: { rotulo: 'Produtos ativos', grupo: 'Uso', tipo: 'numero', sql: QTD_PRODUTOS_ATIVOS },
		qtd_precos: { rotulo: 'Preços de produtos', grupo: 'Uso', tipo: 'numero', sql: QTD_PRECOS },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', sql: 'niveis.DATA_CADASTRO' },
		em_uso: { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: EM_USO },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Usados por produtos', definicao: { op: 'E', itens: [{ campo: 'qtd_produtos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem LBV em nenhuma tabela', definicao: { op: 'E', itens: [{ campo: 'qtd_tabelas', operador: 'igual', valor: 0 }] } },
	{ nome: 'Inativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /nivel/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const tabelas = await publico.query(
			"SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(DESCRICAO)) texto FROM tab_precos ORDER BY DESCRICAO",
			{ type: QueryTypes.SELECT }
		);
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (c.campo === 'tabela' ? { ...c, opcoes: tabelas } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de níveis:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, LETRA, QTD_PRODUTOS, QTD_PRECOS, QTD_TABELAS };
