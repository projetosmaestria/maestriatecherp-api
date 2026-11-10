const bancoEmpresa = require('../../../utils/banco_empresa');
const { TIPOS } = require('./regras');

/*
 * Expressões SQL, filtro avançado e colunas da grid das características. A listagem é SQL direto sobre
 * publico.caracteristicas (apelido "c"). `orcamentos` diz se o banco tem principal.carac_orca (alguns não têm): sem a
 * tabela, o uso em orçamentos fica zero. Mantenha CAMPOS e COLUNAS alinhados.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');

const QTD = {
	produtos: () => `(SELECT COUNT(*) FROM ${PUB()}.carac_prod x WHERE x.CARAC = c.CODIGO)`,
	padronizados: () => `(SELECT COUNT(*) FROM ${PUB()}.caracteristica_padronizado x WHERE x.CARACTERISTICA_ID = c.CODIGO)`,
	orcamentos: (tem) => (tem ? `(SELECT COUNT(DISTINCT x.ORCAMENTO) FROM ${PRI()}.carac_orca x WHERE x.CARAC = c.CODIGO)` : '0'),
};
const EM_USO = (tem) => `IF(EXISTS (SELECT 1 FROM ${PUB()}.carac_prod x WHERE x.CARAC = c.CODIGO)
	OR EXISTS (SELECT 1 FROM ${PUB()}.caracteristica_padronizado x WHERE x.CARACTERISTICA_ID = c.CODIGO)
	${tem ? `OR EXISTS (SELECT 1 FROM ${PRI()}.carac_orca x WHERE x.CARAC = c.CODIGO)` : ''}, 'S', 'N')`;

/** Campos do filtro avançado. */
function campos({ orcamentos = true } = {}) {
	return {
		codigo: { rotulo: 'Código', grupo: 'Característica', tipo: 'numero', sql: 'c.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Característica', tipo: 'texto', sql: 'c.DESCRICAO' },
		descricao_reduzida: { rotulo: 'Descrição reduzida', grupo: 'Característica', tipo: 'texto', sql: "IFNULL(c.DESCRICAO_REDUZIDA, '')" },
		unidade: { rotulo: 'Unidade', grupo: 'Característica', tipo: 'texto', sql: 'c.UNIDADE' },
		tipo: { rotulo: 'Tipo', grupo: 'Característica', tipo: 'lista', valorTexto: true, sql: "IFNULL(c.TIPO, 'NUMERO')" },
		peso: { rotulo: 'Entra no cálculo do peso', grupo: 'Parâmetros', tipo: 'sn', sql: "IF(c.UTILIZADA_CALCULO_PESO = 'S', 'S', 'N')" },
		volume: { rotulo: 'Entra no cálculo do volume', grupo: 'Parâmetros', tipo: 'sn', sql: "IF(c.UTILIZADA_CALCULO_VOLUME = 'S', 'S', 'N')" },
		em_uso: { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: EM_USO(orcamentos), ajuda: 'Com valor em algum produto, padronizado ou orçamento.' },
		qtd_produtos: { rotulo: 'Quantidade de produtos', grupo: 'Uso', tipo: 'numero', sql: QTD.produtos() },
		qtd_padronizados: { rotulo: 'Quantidade de padronizados', grupo: 'Uso', tipo: 'numero', sql: QTD.padronizados() },
		qtd_orcamentos: { rotulo: 'Quantidade de orçamentos', grupo: 'Uso', tipo: 'numero', sql: QTD.orcamentos(orcamentos) },
	};
}

const opcoes = () => ({ tipo: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })) });

/* Colunas da grid: as padrão reproduzem a grid do desktop (código, descrição, unidade) mais o tipo e o uso. */
function colunas({ orcamentos = true } = {}) {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Característica', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Característica', tipo: 'caracteristica', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		unidade: { rotulo: 'Unidade', grupo: 'Característica', tipo: 'texto', padrao: true, dado: 'unidade', ordem: 'unidade' },
		tipo: { rotulo: 'Tipo', grupo: 'Característica', tipo: 'tipo', padrao: true, dado: 'tipo', ordem: 'tipo' },
		calculo: { rotulo: 'Peso / volume', grupo: 'Parâmetros', tipo: 'calculo', padrao: true, dado: 'calculo' },
		qtd_produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'numero', padrao: true, sql: QTD.produtos() },
		qtd_padronizados: { rotulo: 'Padronizados', grupo: 'Uso', tipo: 'numero', sql: QTD.padronizados() },
		qtd_orcamentos: { rotulo: 'Orçamentos', grupo: 'Uso', tipo: 'numero', sql: QTD.orcamentos(orcamentos) },
	};
}

const ORDENACOES = { codigo: 'c.CODIGO', descricao: 'c.DESCRICAO', unidade: 'c.UNIDADE', tipo: "IFNULL(c.TIPO, 'NUMERO')" };

const ATALHOS = [
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Do tipo texto', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['TEXTO'] }] } },
	{ nome: 'No cálculo de peso ou volume', definicao: { op: 'OU', itens: [{ campo: 'peso', operador: 'sim' }, { campo: 'volume', operador: 'sim' }] } },
];

module.exports = { PUB, PRI, QTD, EM_USO, campos, opcoes, colunas, ORDENACOES, ATALHOS };
