const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid da classificação de produtos. A listagem é SQL direto sobre
 * publico.classificacao_produto (apelido "c"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PUB = () => bancoEmpresa.banco('publico');

const NIVEL = "(CHAR_LENGTH(c.COD_CLASSIFICACAO) - CHAR_LENGTH(REPLACE(c.COD_CLASSIFICACAO, '.', '')) + 1)";
const QTD = {
	produtos: () => `(SELECT COUNT(*) FROM ${PUB()}.cad_prod p WHERE p.CLASSIFICACAO_ID = c.ID)`,
	produtos_total: () => `(SELECT COUNT(*) FROM ${PUB()}.cad_prod p JOIN ${PUB()}.classificacao_produto x ON x.ID = p.CLASSIFICACAO_ID
		WHERE x.COD_CLASSIFICACAO = c.COD_CLASSIFICACAO OR x.COD_CLASSIFICACAO LIKE CONCAT(c.COD_CLASSIFICACAO, '.%'))`,
	filhas: () => `(SELECT COUNT(*) FROM ${PUB()}.classificacao_produto f WHERE f.COD_CLASSIFICACAO LIKE CONCAT(c.COD_CLASSIFICACAO, '.%')
		AND CHAR_LENGTH(f.COD_CLASSIFICACAO) - CHAR_LENGTH(REPLACE(f.COD_CLASSIFICACAO, '.', '')) = CHAR_LENGTH(c.COD_CLASSIFICACAO) - CHAR_LENGTH(REPLACE(c.COD_CLASSIFICACAO, '.', '')) + 1)`,
};
const CADASTRO = "IF(c.DATA_CADASTRO > '1900-01-01', c.DATA_CADASTRO, NULL)";

/** Campos do filtro avançado. */
function campos() {
	return {
		id: { rotulo: 'Nº (código reduzido)', grupo: 'Classificação', tipo: 'numero', sql: 'c.ID' },
		classificacao: { rotulo: 'Código da classificação', grupo: 'Classificação', tipo: 'texto', sql: 'c.COD_CLASSIFICACAO' },
		nome: { rotulo: 'Nome', grupo: 'Classificação', tipo: 'texto', sql: 'c.NOME' },
		nivel: { rotulo: 'Nível', grupo: 'Classificação', tipo: 'numero', sql: NIVEL },
		ativo: { rotulo: 'Ativa', grupo: 'Classificação', tipo: 'sn', sql: "IF(c.ATIVO = 'N', 'N', 'S')" },
		cadastro: { rotulo: 'Data de cadastro', grupo: 'Classificação', tipo: 'data', sql: CADASTRO },
		com_filhas: { rotulo: 'Tem classificações abaixo', grupo: 'Estrutura', tipo: 'sn', sql: `IF(${QTD.filhas()} > 0, 'S', 'N')` },
		fora_padrao: { rotulo: 'Código fora do padrão', grupo: 'Estrutura', tipo: 'sn', ajuda: 'Código que o "Ajustar estrutura" mudaria.',
			sql: "IF(c.COD_CLASSIFICACAO REGEXP '^[0-9]{2}([.][0-9]{2}([.][0-9]{3}([.][0-9]{3}([.][0-9]{4}([.][0-9]{4}([.][0-9]{4}([.][0-9]{4})?)?)?)?)?)?)?$', 'N', 'S')" },
		qtd_produtos: { rotulo: 'Produtos na classificação', grupo: 'Produtos', tipo: 'numero', sql: QTD.produtos() },
		com_produtos: { rotulo: 'Com produtos (nela ou abaixo)', grupo: 'Produtos', tipo: 'sn', sql: `IF(${QTD.produtos_total()} > 0, 'S', 'N')` },
		produto: {
			rotulo: 'Classificação do produto', grupo: 'Produtos', tipo: 'lista', sql: 'c.ID', busca: { endpoint: '/produto/', titulo: 'Selecionar produto' },
			emLista: (v) => `EXISTS (SELECT 1 FROM ${PUB()}.cad_prod p WHERE p.CLASSIFICACAO_ID = c.ID AND p.CODIGO IN (${v}))`,
		},
	};
}

/* Colunas da grid: as padrão reproduzem a grid do desktop (código reduzido, classificação, nome) mais nível e produtos. */
function colunas() {
	return {
		classificacao: { rotulo: 'Classificação', grupo: 'Classificação', tipo: 'arvore', padrao: true, fixa: true, dado: 'classificacao', ordem: 'classificacao' },
		id: { rotulo: 'Nº', grupo: 'Classificação', tipo: 'numero', padrao: true, dado: 'id', ordem: 'id' },
		nivel: { rotulo: 'Nível', grupo: 'Classificação', tipo: 'numero', padrao: true, dado: 'nivel', ordem: 'nivel' },
		ativo: { rotulo: 'Situação', grupo: 'Classificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		qtd_produtos: { rotulo: 'Produtos', grupo: 'Produtos', tipo: 'numero', padrao: true, sql: QTD.produtos() },
		qtd_produtos_total: { rotulo: 'Produtos com as de baixo', grupo: 'Produtos', tipo: 'numero', sql: QTD.produtos_total() },
		qtd_filhas: { rotulo: 'Classificações abaixo', grupo: 'Estrutura', tipo: 'numero', sql: QTD.filhas() },
		cadastro: { rotulo: 'Cadastro', grupo: 'Classificação', tipo: 'data', sql: CADASTRO },
	};
}

const ORDENACOES = { classificacao: 'c.COD_CLASSIFICACAO', id: 'c.ID', nivel: NIVEL, ativo: 'c.ATIVO', nome: 'c.NOME' };

const ATALHOS = [
	{ nome: 'Com produtos', definicao: { op: 'E', itens: [{ campo: 'com_produtos', operador: 'sim' }] } },
	{ nome: 'Último nível (sem classificações abaixo)', definicao: { op: 'E', itens: [{ campo: 'com_filhas', operador: 'nao' }] } },
	{ nome: 'Código fora do padrão', definicao: { op: 'E', itens: [{ campo: 'fora_padrao', operador: 'sim' }] } },
];

module.exports = { PUB, NIVEL, QTD, campos, colunas, ORDENACOES, ATALHOS };
