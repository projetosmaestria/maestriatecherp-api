const bancoEmpresa = require('../../../utils/banco_empresa');
const { SITUACOES, SITUACOES_CTE } = require('./constantes');

/*
 * Documentos fiscais recebidos: expressões SQL do filtro avançado (CAMPOS) e colunas da grid (COLUNAS) sobre
 * ${DB_PREFIX}_principal.nfe_destinadas (apelido "n"). Mantenha os dois catálogos alinhados. A listagem nunca lê
 * n.XML (longtext do desktop): o XML fica em dfe_documento_xml.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const DIGITOS = (c) => `REPLACE(REPLACE(REPLACE(${c}, '.', ''), '-', ''), '/', '')`;

const SQL = {
	xml_completo: () => `IF(EXISTS (SELECT 1 FROM ${PRI()}.dfe_documento_xml x WHERE x.NFE_DESTINADAS_ID = n.ID AND x.TIPO = 'COMPLETO') OR (n.TIPO_NFE = 'CTE' AND n.IMPORTOU_XML = 'S'), 'S', 'N')`,
	nota_lancada: () => `IFNULL(NULLIF(n.NOTA_FISCAL_CTE_ID, 0), (SELECT nf.CODIGO FROM ${PRI()}.cad_nf nf WHERE nf.CHAVE_NFE = n.CHAVE_NFE AND nf.FILIAL = n.EMPRESA AND nf.CANCELADA <> 'S' AND n.TIPO_NFE = 'NFE' LIMIT 1))`,
	// XML completo para lançar: o baixado pelo SAX Web ou o que o SAX desktop guardou na linha
	tem_xml: () => `IF(EXISTS (SELECT 1 FROM ${PRI()}.dfe_documento_xml x WHERE x.NFE_DESTINADAS_ID = n.ID AND x.TIPO = 'COMPLETO') OR n.XML LIKE '%<infNFe %' OR n.XML LIKE '%<infCte %', 'S', 'N')`,
	lancada: () => `IF(${SQL.nota_lancada()} IS NULL, 'N', 'S')`,
	fornecedor: () => `(SELECT f.CODIGO FROM ${PUB()}.cad_forn f WHERE ${DIGITOS('f.CNPJ')} = n.CNPJ AND n.CNPJ <> '' ORDER BY f.CODIGO LIMIT 1)`,
	eventos: () => `(SELECT COUNT(*) FROM ${PRI()}.eve_manifesto e WHERE e.ID_NFE_DESTINADAS = n.ID)`,
	base_prazo: () => "COALESCE(n.DATA_AUTORIZACAO, NULLIF(n.DATA_CONSULTA, '0000-00-00'), NULLIF(n.DATA_EMISSAO, '0000-00-00'))",
};

const listaSituacoes = () => [
	...Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto: `${texto}${valor === '3' ? ' (NF-e) / Em desacordo (CT-e)' : ''}` })),
];

/** Campos do filtro avançado. */
function campos() {
	return {
		tipo: { rotulo: 'Tipo de documento', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: 'n.TIPO_NFE' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Documento', tipo: 'texto', sql: 'n.CHAVE_NFE', normalizar: 'documento' },
		numero: { rotulo: 'Número (CT-e)', grupo: 'Documento', tipo: 'texto', sql: "IFNULL(n.NUMERO_CTE, '')" },
		emissao: { rotulo: 'Emissão', grupo: 'Documento', tipo: 'data', sql: "NULLIF(n.DATA_EMISSAO, '0000-00-00')" },
		autorizacao: { rotulo: 'Autorização', grupo: 'Documento', tipo: 'data', sql: `DATE(${SQL.base_prazo()})` },
		valor: { rotulo: 'Valor', grupo: 'Documento', tipo: 'numero', sql: 'n.VALOR_NFE' },
		situacao_doc: { rotulo: 'Situação do documento', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: "IF(n.SITUACAO_NFE = '', 'A', n.SITUACAO_NFE)" },
		entrada_saida: { rotulo: 'Entrada ou saída (NF-e)', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: 'n.ENT_SAI' },
		nsu: { rotulo: 'NSU', grupo: 'Documento', tipo: 'numero', sql: 'n.NSU' },
		emitente: { rotulo: 'Emitente (nome)', grupo: 'Emitente', tipo: 'texto', sql: 'n.NOME' },
		emitente_doc: { rotulo: 'CNPJ/CPF do emitente', grupo: 'Emitente', tipo: 'texto', sql: 'n.CNPJ', normalizar: 'documento' },
		emitente_ie: { rotulo: 'Inscrição estadual do emitente', grupo: 'Emitente', tipo: 'texto', sql: 'n.IE' },
		fornecedor: { rotulo: 'Emitente cadastrado como fornecedor', grupo: 'Emitente', tipo: 'sn', sql: `IF(${SQL.fornecedor()} IS NULL, 'N', 'S')` },
		manifesto: { rotulo: 'Situação da manifestação', grupo: 'Manifestação', tipo: 'lista', valorTexto: true, sql: 'CAST(n.SITUACAO_MANIFESTO AS CHAR)' },
		eventos: { rotulo: 'Quantidade de eventos', grupo: 'Manifestação', tipo: 'numero', sql: SQL.eventos() },
		xml_completo: { rotulo: 'XML completo baixado', grupo: 'Manifestação', tipo: 'sn', sql: SQL.xml_completo() },
		lancada: { rotulo: 'Lançado como nota no MaestriaTech', grupo: 'Lançamento', tipo: 'sn', sql: SQL.lancada() },
		cte_remetente: { rotulo: 'CNPJ/CPF do remetente (CT-e)', grupo: 'CT-e', tipo: 'texto', sql: "IFNULL(n.CNPJ_REMETENTE, '')", normalizar: 'documento' },
		cte_destinatario: { rotulo: 'CNPJ/CPF do destinatário (CT-e)', grupo: 'CT-e', tipo: 'texto', sql: "IFNULL(n.CNPJ_DESTINATARIO, '')", normalizar: 'documento' },
		cte_valor_icms: { rotulo: 'Valor do ICMS (CT-e)', grupo: 'CT-e', tipo: 'numero', sql: 'IFNULL(n.VALOR_ICMS, 0)' },
		cte_nfe: { rotulo: 'Chave de NF-e transportada (CT-e)', grupo: 'CT-e', tipo: 'texto', normalizar: 'documento',
			sql: `IFNULL((SELECT GROUP_CONCAT(d.CHAVE) FROM ${PRI()}.cte_destinadas_documentos d WHERE d.CTE_DESTINADA_ID = n.ID), '')` },
	};
}

function opcoes() {
	return {
		tipo: [{ valor: 'NFE', texto: 'NF-e' }, { valor: 'CTE', texto: 'CT-e' }],
		situacao_doc: [{ valor: 'A', texto: 'Autorizada' }, { valor: 'C', texto: 'Cancelada' }, { valor: 'D', texto: 'Denegada' }],
		entrada_saida: [{ valor: 'E', texto: 'Entrada' }, { valor: 'S', texto: 'Saída' }],
		manifesto: listaSituacoes(),
	};
}

/* Colunas da grid: as padrão seguem a consulta do desktop (emissão, emitente, valor, situações) mais o prazo. */
function colunas() {
	return {
		emissao: { rotulo: 'Emissão', grupo: 'Documento', tipo: 'data', padrao: true, dado: 'emissao', ordem: 'emissao' },
		tipo: { rotulo: 'Tipo', grupo: 'Documento', tipo: 'tipo_doc', padrao: true, dado: 'tipo', ordem: 'tipo' },
		emitente: { rotulo: 'Emitente', grupo: 'Emitente', tipo: 'emitente', padrao: true, fixa: true, dado: 'emitente', ordem: 'emitente' },
		valor: { rotulo: 'Valor', grupo: 'Documento', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		situacao_doc: { rotulo: 'Documento', grupo: 'Documento', tipo: 'situacao_doc', padrao: true, dado: 'situacao', ordem: 'situacao_doc' },
		manifesto: { rotulo: 'Manifestação', grupo: 'Manifestação', tipo: 'manifesto', padrao: true, dado: 'situacao_manifesto', ordem: 'manifesto' },
		prazo: { rotulo: 'Prazo', grupo: 'Manifestação', tipo: 'prazo', padrao: true, dado: 'prazos', ordem: 'autorizacao' },
		empresa: { rotulo: 'Empresa', grupo: 'Documento', tipo: 'texto', padrao: true, dado: 'empresa_nome', ordem: 'empresa' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Documento', tipo: 'chave', dado: 'chave', ordem: 'chave' },
		numero: { rotulo: 'Número (CT-e)', grupo: 'Documento', tipo: 'texto', dado: 'numero' },
		autorizacao: { rotulo: 'Autorização', grupo: 'Documento', tipo: 'data', dado: 'autorizacao', ordem: 'autorizacao' },
		nsu: { rotulo: 'NSU', grupo: 'Documento', tipo: 'numero', dado: 'nsu', ordem: 'nsu' },
		emitente_ie: { rotulo: 'IE do emitente', grupo: 'Emitente', tipo: 'texto', dado: 'ie' },
		xml_completo: { rotulo: 'XML completo', grupo: 'Manifestação', tipo: 'sn', sql: SQL.xml_completo() },
		eventos: { rotulo: 'Eventos', grupo: 'Manifestação', tipo: 'numero', sql: SQL.eventos() },
		lancada: { rotulo: 'Nota no MaestriaTech', grupo: 'Lançamento', tipo: 'nota_lancada', dado: 'nota_lancada' },
		cte_remetente: { rotulo: 'Remetente (CT-e)', grupo: 'CT-e', tipo: 'texto', dado: 'cte_remetente' },
		cte_destinatario: { rotulo: 'Destinatário (CT-e)', grupo: 'CT-e', tipo: 'texto', dado: 'cte_destinatario' },
		cte_valor_icms: { rotulo: 'ICMS (CT-e)', grupo: 'CT-e', tipo: 'moeda', dado: 'cte_valor_icms' },
	};
}

const ORDENACOES = {
	emissao: 'n.DATA_EMISSAO', tipo: 'n.TIPO_NFE', emitente: 'n.NOME', valor: 'n.VALOR_NFE', situacao_doc: 'n.SITUACAO_NFE', manifesto: 'n.SITUACAO_MANIFESTO',
	autorizacao: SQL.base_prazo(), empresa: 'n.EMPRESA', chave: 'n.CHAVE_NFE', nsu: 'n.NSU',
};

const ATALHOS = [
	{ nome: 'NF-e sem manifestação', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['NFE'] }, { campo: 'manifesto', operador: 'em', valor: ['0'] }] } },
	{ nome: 'Com ciência e sem conclusão', definicao: { op: 'E', itens: [{ campo: 'manifesto', operador: 'em', valor: ['2'] }] } },
	{ nome: 'Emitente sem cadastro de fornecedor', definicao: { op: 'E', itens: [{ campo: 'fornecedor', operador: 'nao' }] } },
	{ nome: 'CT-e ainda não lançados', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['CTE'] }, { campo: 'lancada', operador: 'nao' }] } },
	{ nome: 'Cancelados pelo emitente', definicao: { op: 'E', itens: [{ campo: 'situacao_doc', operador: 'em', valor: ['C'] }] } },
];

module.exports = { PRI, PUB, SQL, DIGITOS, campos, opcoes, colunas, ORDENACOES, ATALHOS, SITUACOES, SITUACOES_CTE };
