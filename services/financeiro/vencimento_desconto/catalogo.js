const b = require('../baixa/banco');
const { TIPOS } = require('./regras');

/*
 * Expressões SQL, filtro avançado e colunas da grid do cadastro de vencimentos/descontos: financeiro.cad_venc_desc "v",
 * com os códigos nos sistemas de folha (itens_planilhaholerit "i") e o uso nos holerites (itens_holerite "h").
 * `estrutura` = { itens, holerites }: false quando o banco não tem a tabela (as contagens viram 0).
 * Mantenha CAMPOS e COLUNAS alinhados.
 */

const FROM = () => `FROM ${b.FIN()}.cad_venc_desc v`;
const TIPO = "IF(v.VENC_DESC = 'D', 'D', 'V')";

/** Quantidade de códigos de sistemas de folha ligados ao evento. */
const REFERENCIAS = ({ itens = true } = {}) => (itens
	? `(SELECT COUNT(*) FROM ${b.FIN()}.itens_planilhaholerit i WHERE i.VENC_DESC_ID = v.CODIGO)`
	: '0');

/** Códigos nos sistemas de folha, para busca ("2107 | 5805"). */
const CODIGOS = ({ itens = true } = {}) => (itens
	? `(SELECT GROUP_CONCAT(i.CODIGO ORDER BY i.CODIGO SEPARATOR ' | ') FROM ${b.FIN()}.itens_planilhaholerit i WHERE i.VENC_DESC_ID = v.CODIGO)`
	: "''");

/** Holerites que usam o evento. */
const HOLERITES = ({ holerites = true } = {}) => (holerites
	? `(SELECT COUNT(DISTINCT h.LIG_ID_HOLERITE) FROM ${b.FIN()}.itens_holerite h WHERE h.COD_VENC_DESC = v.CODIGO)`
	: '0');

/**
 * 'S' quando algum código do evento também está ligado a outro evento no mesmo sistema: na importação da planilha
 * o desktop pega o primeiro que achar, e o valor pode cair no evento errado.
 */
const REPETIDO = ({ itens = true } = {}) => (itens
	? `IF(EXISTS (SELECT 1 FROM ${b.FIN()}.itens_planilhaholerit i JOIN ${b.FIN()}.itens_planilhaholerit o
		ON o.CODIGO = i.CODIGO AND o.SISTEMA_FOLHA_ID = i.SISTEMA_FOLHA_ID AND o.VENC_DESC_ID <> i.VENC_DESC_ID
		WHERE i.VENC_DESC_ID = v.CODIGO), 'S', 'N')`
	: "'N'");

/** Campos do filtro avançado. */
function campos(estrutura = {}) {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Vencimento/desconto', tipo: 'texto', sql: "IFNULL(v.DESCRICAO, '')" },
		codigo: { rotulo: 'Código', grupo: 'Vencimento/desconto', tipo: 'numero', sql: 'v.CODIGO' },
		tipo: { rotulo: 'Tipo', grupo: 'Vencimento/desconto', tipo: 'lista', valorTexto: true, sql: TIPO },
		referencia: { rotulo: 'Referência', grupo: 'Vencimento/desconto', tipo: 'texto', sql: "IFNULL(v.REFERENCIA, '')" },
		sistema: {
			rotulo: 'Tem código no sistema de folha', grupo: 'Sistemas de folha', tipo: 'lista', sql: 'v.CODIGO',
			emLista: (lista) => (estrutura.itens === false ? '0 = 1'
				: `EXISTS (SELECT 1 FROM ${b.FIN()}.itens_planilhaholerit i WHERE i.VENC_DESC_ID = v.CODIGO AND i.SISTEMA_FOLHA_ID IN (${lista}))`),
		},
		codigo_sistema: { rotulo: 'Código no sistema de folha', grupo: 'Sistemas de folha', tipo: 'texto', sql: `IFNULL(${CODIGOS(estrutura)}, '')` },
		referencias: { rotulo: 'Quantidade de códigos de sistemas', grupo: 'Sistemas de folha', tipo: 'numero', sql: REFERENCIAS(estrutura) },
		repetido: { rotulo: 'Código ligado a outro vencimento/desconto', grupo: 'Sistemas de folha', tipo: 'sn', sql: REPETIDO(estrutura) },
		holerites: { rotulo: 'Holerites que usam', grupo: 'Uso', tipo: 'numero', sql: HOLERITES(estrutura) },
	};
}

/*
 * Colunas da grid: as do desktop (código, descrição com o tipo em cor, referência) e os códigos nos sistemas (a
 * sub-grid do desktop), mais o uso nos holerites. Tipos próprios (desenhados no front): codigo, evento (descrição
 * com o selo V/D), tipo, sistemas (códigos por sistema), contagem e alerta.
 */
function colunas(estrutura = {}) {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Vencimento/desconto', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Vencimento/desconto', tipo: 'evento', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		tipo: { rotulo: 'Tipo', grupo: 'Vencimento/desconto', tipo: 'tipo', padrao: true, dado: 'tipo', ordem: 'tipo' },
		referencia: { rotulo: 'Referência', grupo: 'Vencimento/desconto', tipo: 'texto', padrao: true, dado: 'referencia', ordem: 'referencia' },
		sistemas: { rotulo: 'Códigos nos sistemas de folha', grupo: 'Sistemas de folha', tipo: 'sistemas', padrao: true, dado: 'referencias' },
		holerites: { rotulo: 'Holerites', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: HOLERITES(estrutura) },
		quantidade_codigos: { rotulo: 'Qtde. de códigos', grupo: 'Sistemas de folha', tipo: 'contagem', sql: REFERENCIAS(estrutura) },
		repetido: { rotulo: 'Código repetido', grupo: 'Sistemas de folha', tipo: 'alerta', sql: REPETIDO(estrutura) },
	};
}

// Ordenação da listagem: campo da tela -> expressão
const ORDENACOES = { codigo: 'v.CODIGO', descricao: 'v.DESCRICAO', tipo: TIPO, referencia: 'v.REFERENCIA' };

const OPCOES_TIPO = Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto }));

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem código em sistema de folha', definicao: { op: 'E', itens: [{ campo: 'referencias', operador: 'igual', valor: 0 }] } },
	{ nome: 'Código ligado a outro vencimento/desconto', definicao: { op: 'E', itens: [{ campo: 'repetido', operador: 'sim' }] } },
	{ nome: 'Nunca usados em holerites', definicao: { op: 'E', itens: [{ campo: 'holerites', operador: 'igual', valor: 0 }] } },
];

module.exports = { FROM, TIPO, REFERENCIAS, CODIGOS, HOLERITES, REPETIDO, campos, colunas, ORDENACOES, OPCOES_TIPO, ATALHOS };
