const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid das etiquetas do produto. A listagem é SQL direto sobre
 * publico.imagem (apelido "i"); o uso fica em publico.produto_imagem.
 */

const PUB = () => bancoEmpresa.banco('publico');
const QTD_PRODUTOS = () => `(SELECT COUNT(DISTINCT p.ID_PRODUTO) FROM ${PUB()}.produto_imagem p WHERE p.ID_IMAGEM = i.ID)`;
const MONOCROMATICA = "IF(LEFT(i.ARQUIVO, 2) = 'BM' AND ORD(SUBSTRING(i.ARQUIVO, 29, 1)) = 1, 'S', 'N')";
const CADASTRO = "IF(i.DATA_CADASTRO > '1900-01-01', i.DATA_CADASTRO, NULL)";

function campos() {
	return {
		id: { rotulo: 'Código', grupo: 'Etiqueta', tipo: 'numero', sql: 'i.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Etiqueta', tipo: 'texto', sql: 'i.DESCRICAO' },
		nome_arquivo: { rotulo: 'Nome do arquivo', grupo: 'Etiqueta', tipo: 'texto', sql: 'i.NOME_ARQUIVO' },
		cadastro: { rotulo: 'Data de cadastro', grupo: 'Etiqueta', tipo: 'data', sql: CADASTRO },
		monocromatica: { rotulo: 'Monocromática (aceita pela impressora)', grupo: 'Imagem', tipo: 'sn', sql: MONOCROMATICA },
		bytes: { rotulo: 'Tamanho do arquivo (bytes)', grupo: 'Imagem', tipo: 'numero', sql: 'LENGTH(i.ARQUIVO)' },
		qtd_produtos: { rotulo: 'Quantidade de produtos', grupo: 'Uso', tipo: 'numero', sql: QTD_PRODUTOS() },
		em_uso: { rotulo: 'Usada em produtos', grupo: 'Uso', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${PUB()}.produto_imagem p WHERE p.ID_IMAGEM = i.ID), 'S', 'N')` },
		produto: {
			rotulo: 'Está no produto', grupo: 'Uso', tipo: 'lista', sql: 'i.ID', busca: { endpoint: '/produto/', titulo: 'Selecionar produto' },
			emLista: (v) => `EXISTS (SELECT 1 FROM ${PUB()}.produto_imagem p WHERE p.ID_IMAGEM = i.ID AND p.ID_PRODUTO IN (${v}))`,
		},
	};
}

function colunas() {
	return {
		imagem: { rotulo: 'Imagem', grupo: 'Etiqueta', tipo: 'imagem', padrao: true, fixa: true, dado: 'imagem' },
		id: { rotulo: 'Cód.', grupo: 'Etiqueta', tipo: 'numero', padrao: true, dado: 'id', ordem: 'id' },
		descricao: { rotulo: 'Descrição', grupo: 'Etiqueta', tipo: 'etiqueta', padrao: true, dado: 'descricao', ordem: 'descricao' },
		medidas: { rotulo: 'Tamanho', grupo: 'Imagem', tipo: 'medidas', padrao: true, dado: 'medidas' },
		qtd_produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'numero', padrao: true, sql: QTD_PRODUTOS(), ordem: 'qtd_produtos' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Etiqueta', tipo: 'data', sql: CADASTRO, ordem: 'cadastro' },
	};
}

const ORDENACOES = () => ({ id: 'i.ID', descricao: 'i.DESCRICAO', cadastro: 'i.DATA_CADASTRO', qtd_produtos: QTD_PRODUTOS() });

const ATALHOS = [
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Não monocromáticas', definicao: { op: 'E', itens: [{ campo: 'monocromatica', operador: 'nao' }] } },
];

module.exports = { PUB, QTD_PRODUTOS, campos, colunas, ORDENACOES, ATALHOS };
