const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos itens da lista de serviços. A listagem é SQL direto sobre
 * publico.lista_servicos (apelido "l"; no banco antigo, a tabela com as colunas que faltam). Mantenha CAMPOS e COLUNAS
 * alinhados. `tributacao` = o banco tem principal.tributacao_municipio.
 */

const PRI = () => bancoEmpresa.banco('principal');
const QTD_TRIBUTACOES = () => `(SELECT COUNT(*) FROM ${PRI()}.tributacao_municipio t WHERE t.CODIGO_SERVICO_ID = l.CODIGO)`;
const GRUPO = "LEFT(TRIM(l.CODIGO_SERVICO), 2)";

function campos({ tributacao = true } = {}) {
	return {
		codigo: { rotulo: 'Código', grupo: 'Item', tipo: 'numero', sql: 'l.CODIGO' },
		codigo_servico: { rotulo: 'Item da LC 116', grupo: 'Item', tipo: 'texto', sql: 'TRIM(l.CODIGO_SERVICO)', ajuda: 'Ex.: 01.01' },
		grupo: { rotulo: 'Grupo do item (2 primeiros dígitos)', grupo: 'Item', tipo: 'texto', sql: GRUPO, ajuda: 'Ex.: 14 = serviços relativos a bens de terceiros' },
		descricao: { rotulo: 'Descrição', grupo: 'Item', tipo: 'texto', sql: 'l.DESCRICAO' },
		codigo_municipio: { rotulo: 'Código do serviço no município', grupo: 'Município', tipo: 'texto', sql: "COALESCE(l.CODIGO_SERVICO_MUNICIPIO, '')" },
		...(tributacao ? {
			tem_tributacao: { rotulo: 'Tem códigos de tributação do município', grupo: 'Município', tipo: 'sn', sql: `IF(${QTD_TRIBUTACOES()} > 0, 'S', 'N')` },
			// Os códigos de tributação do item juntos ("1401001 1401002"): "contém" acha o item por qualquer um deles
			tributacao: {
				rotulo: 'Códigos de tributação do município', grupo: 'Município', tipo: 'texto',
				sql: `(SELECT GROUP_CONCAT(t.CODIGO_TRIBUTACAO_MUNICIPIO SEPARATOR ' ') FROM ${PRI()}.tributacao_municipio t WHERE t.CODIGO_SERVICO_ID = l.CODIGO)`,
			},
		} : {}),
	};
}

/* Colunas da grid: as padrão trazem as do desktop (código, item e descrição) com o código do município e as tributações. */
function colunas() {
	return {
		codigo_servico: { rotulo: 'Item', grupo: 'Item', tipo: 'item', padrao: true, dado: 'codigo_servico', ordem: 'codigo_servico' },
		descricao: { rotulo: 'Descrição', grupo: 'Item', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		codigo_municipio: { rotulo: 'Código no município', grupo: 'Município', tipo: 'texto', padrao: true, dado: 'codigo_servico_municipio', ordem: 'codigo_municipio' },
		tributacoes: { rotulo: 'Tributação do município', grupo: 'Município', tipo: 'tributacoes', padrao: true, dado: 'tributacoes' },
		codigo: { rotulo: 'Cód.', grupo: 'Item', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDENACOES = () => ({
	codigo_servico: ['TRIM(l.CODIGO_SERVICO)'], descricao: ['l.DESCRICAO'], codigo: ['l.CODIGO'], codigo_municipio: ["COALESCE(l.CODIGO_SERVICO_MUNICIPIO, '')"],
});

const ATALHOS = [
	{ nome: 'Com códigos de tributação do município', definicao: { op: 'E', itens: [{ campo: 'tem_tributacao', operador: 'sim' }] } },
	{ nome: 'Com código do serviço no município', definicao: { op: 'E', itens: [{ campo: 'codigo_municipio', operador: 'preenchido' }] } },
];

module.exports = { PRI, campos, colunas, ORDENACOES, ATALHOS };
