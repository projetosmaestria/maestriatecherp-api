const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos modelos de produto. A listagem é SQL direto sobre
 * publico.modelo_produto (apelido "m"); os produtos ficam em publico.cad_prod (ID_MODELO, sem índice).
 */

const PUB = () => bancoEmpresa.banco('publico');
const QTD_PRODUTOS = () => `(SELECT COUNT(*) FROM ${PUB()}.cad_prod p WHERE p.ID_MODELO = m.ID)`;
const CADASTRO = "IF(m.DATA_CADASTRO > '1900-01-01', m.DATA_CADASTRO, NULL)";

function campos() {
	return {
		id: { rotulo: 'Código', grupo: 'Modelo', tipo: 'numero', sql: 'm.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Modelo', tipo: 'texto', sql: 'm.DESCRICAO' },
		ativo: { rotulo: 'Ativo', grupo: 'Modelo', tipo: 'sn', sql: "IF(m.ATIVO = 'N', 'N', 'S')" },
		cadastro: { rotulo: 'Data de cadastro', grupo: 'Modelo', tipo: 'data', sql: CADASTRO },
		qtd_produtos: { rotulo: 'Quantidade de produtos', grupo: 'Uso', tipo: 'numero', sql: QTD_PRODUTOS() },
		em_uso: { rotulo: 'Usado em produtos', grupo: 'Uso', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${PUB()}.cad_prod p WHERE p.ID_MODELO = m.ID), 'S', 'N')` },
	};
}

function colunas() {
	return {
		id: { rotulo: 'Cód.', grupo: 'Modelo', tipo: 'numero', padrao: true, dado: 'id', ordem: 'id' },
		descricao: { rotulo: 'Descrição', grupo: 'Modelo', tipo: 'modelo', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		ativo: { rotulo: 'Situação', grupo: 'Modelo', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		qtd_produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'numero', padrao: true, sql: QTD_PRODUTOS(), ordem: 'qtd_produtos' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Modelo', tipo: 'data', padrao: true, sql: CADASTRO, ordem: 'cadastro' },
	};
}

const ORDENACOES = () => ({ id: 'm.ID', descricao: 'm.DESCRICAO', ativo: 'm.ATIVO', cadastro: 'm.DATA_CADASTRO', qtd_produtos: QTD_PRODUTOS() });

const ATALHOS = [
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Com produtos', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'sim' }] } },
];

module.exports = { PUB, QTD_PRODUTOS, campos, colunas, ORDENACOES, ATALHOS };
