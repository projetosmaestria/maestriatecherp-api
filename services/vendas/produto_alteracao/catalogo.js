const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Catálogo da Alteração dinâmica de produtos: permissões, colunas da grid de escolha (tela "produtos_alteracao") e
 * expressões SQL sobre cad_prod (apelido "p", no banco publico). O filtro avançado é o mesmo da tela Produtos
 * (controllers/compra/produto_filtros.js), para valerem os mesmos filtros salvos.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');

const CAMINHO_BASE = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos';
const PERMISSOES = {
	acessar: { codigo: '363.01', funcao: 'Acessar', acao: 'usar a alteração dinâmica de produtos', caminho: `${CAMINHO_BASE} &gt; 363 - Alteração dinâmica` },
	alterar: { codigo: '009.03', funcao: 'Alterar', acao: 'alterar produtos', caminho: `${CAMINHO_BASE} &gt; 009 - Cadastro` },
};

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const NCM = '(SELECT TRIM(cf.NCM) FROM class_fiscal cf WHERE cf.CODIGO = p.CLASS_FISCAL)';
const SUBGRUPO_NOME = '(SELECT TRIM(s.DESCRICAO) FROM subgrupos s WHERE s.COD_GRUPO = p.GRUPO AND s.CODIGO = p.SUBGRUPO AND p.SUBGRUPO <> 0 LIMIT 1)';
const MODELO_NOME = '(SELECT TRIM(mp.DESCRICAO) FROM modelo_produto mp WHERE mp.ID = p.ID_MODELO AND p.ID_MODELO <> 0)';
const CATEGORIA_NOME = '(SELECT TRIM(c.DESCRICAO) FROM cad_categ c WHERE c.CODIGO = p.CATEGORIA AND p.CATEGORIA <> 0)';
const FORNECEDOR_NOME = (coluna) => `(SELECT IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) FROM cad_forn f WHERE f.CODIGO = ${coluna} AND ${coluna} <> 0)`;

/**
 * Colunas da grid. `estrutura` = colunas opcionais existentes no banco da empresa ({ ID_MODELO, COMPRA_AUTOMATICA }).
 * Tipos próprios desenhados no front: produto, situacao.
 */
function colunas(estrutura = { ID_MODELO: true, COMPRA_AUTOMATICA: true }) {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		produto: { rotulo: 'Produto', grupo: 'Identificação', tipo: 'produto', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		num_original: { rotulo: 'Referência', grupo: 'Identificação', tipo: 'texto', padrao: true, sql: "NULLIF(TRIM(p.NUM_ORIGINAL), '')" },
		outro_cod: { rotulo: 'Outro código', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(p.OUTRO_COD), '')" },
		num_fabricante: { rotulo: 'Cód. barras', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(p.NUM_FABRICANTE), '')" },
		grupo: { rotulo: 'Grupo', grupo: 'Classificação', tipo: 'texto', padrao: true, dado: 'grupo_nome', ordem: 'grupo' },
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Classificação', tipo: 'texto', padrao: true, dado: 'subgrupo_nome', ordem: 'subgrupo' },
		marca: { rotulo: 'Marca', grupo: 'Classificação', tipo: 'texto', padrao: true, dado: 'marca_nome', ordem: 'marca' },
		...(estrutura.ID_MODELO ? { modelo: { rotulo: 'Modelo', grupo: 'Classificação', tipo: 'texto', padrao: true, sql: MODELO_NOME } } : {}),
		categoria: { rotulo: 'Categoria', grupo: 'Classificação', tipo: 'texto', sql: CATEGORIA_NOME },
		ncm: { rotulo: 'NCM', grupo: 'Fiscal', tipo: 'texto', padrao: true, sql: NCM },
		cest: { rotulo: 'CEST', grupo: 'Fiscal', tipo: 'texto', sql: "NULLIF(NULLIF(TRIM(p.CEST), ''), '0')" },
		grade: { rotulo: 'Grade', grupo: 'Classificação', tipo: 'texto', sql: '(SELECT TRIM(g.DESCRICAO) FROM grades g WHERE g.CODIGO = p.GRADE AND p.GRADE <> 0)' },
		...(estrutura.COMPRA_AUTOMATICA ? {
			compra_automatica: { rotulo: 'Compra automática', grupo: 'Compras', tipo: 'sn', sql: "IF(p.COMPRA_AUTOMATICA = 'S', 'S', 'N')" },
			fornecedor_compra_automatica: { rotulo: 'Fornecedor da compra automática', grupo: 'Compras', tipo: 'texto', sql: FORNECEDOR_NOME('p.FORNECEDOR_COMPRA_AUTOMATICA_ID') },
		} : {}),
		componentes: { rotulo: 'Componentes na estrutura', grupo: 'Estrutura', tipo: 'numero', sql: '(SELECT COUNT(*) FROM com_prod ce WHERE ce.PRODUTO = p.CODIGO)' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', padrao: true, sql: dataSql('p.DATA_CADASTRO') },
		ult_compra: { rotulo: 'Última compra', grupo: 'Datas', tipo: 'data', sql: dataSql('p.ULT_COMPRA') },
		ativo: { rotulo: 'Situação', grupo: 'Classificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
	};
}

// Ordenação das colunas da consulta base (as de "sql" ordenam pelo próprio valor)
const ORDENS = {
	codigo: 'p.CODIGO', descricao: 'TRIM(p.DESCRICAO)', grupo: 'g.NOME', subgrupo: 'subgrupo_nome', marca: 'm.DESCRICAO', ativo: 'p.ATIVO',
};

module.exports = { PUB, PRI, PERMISSOES, colunas, ORDENS, NCM, SUBGRUPO_NOME, MODELO_NOME, CATEGORIA_NOME, FORNECEDOR_NOME, dataSql };
