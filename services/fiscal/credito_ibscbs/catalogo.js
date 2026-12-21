const { PRI, PUB } = require('./estrutura');
const { SITUACOES, TOLERANCIA } = require('./regras');

/*
 * Expressões SQL da tela de créditos (D = credito_ibscbs_documento, O = soma do que a Receita ou o Comitê Gestor
 * informou, E = estornos que citam a nota), filtro avançado (campos) e colunas da grid (colunas). Tudo depende do
 * tributo escolhido: CBS ou IBS. Mantenha os dois catálogos alinhados.
 */

const ORIGENS_CBS = {
	0: 'Normal', 20: 'Devolução ao fornecedor pelo adquirente', 23: 'Recusa total pelo adquirente', 32: 'Cancelamento pelo adquirente',
	52: 'Devolução por perecimento no transporte',
};
const MODELOS = {
	'01': 'Nota de serviço ou modelo 1', '06': 'Conta de energia', 21: 'Serviço de comunicação', 22: 'Serviço de telecomunicação', 55: 'NF-e', 57: 'CT-e', 62: 'NFCom', 63: 'BP-e', 65: 'NFC-e', 66: 'NF3-e', 67: 'CT-e OS',
};
const REGIMES = { 1: 'Simples Nacional', 2: 'Simples Nacional (excesso de sublimite)', 3: 'Regime normal', 4: 'MEI' };
const FINALIDADES = { 1: 'Normal', 2: 'Complementar', 3: 'Ajuste', 4: 'Devolução', 5: 'Nota de crédito', 6: 'Nota de débito' };

const ehIbs = (tributo) => tributo === 'IBS';

function expressoes(tributo, e = {}) {
	const ibs = ehIbs(tributo);
	const destacado = ibs ? '(D.DESTACADO_IBS_ESTADUAL + D.DESTACADO_IBS_MUNICIPAL)' : 'D.DESTACADO_CBS';
	const semDireito = ibs ? 'D.SEM_DIREITO_IBS' : 'D.SEM_DIREITO_CBS';
	// Crédito presumido da nota emitida pela própria empresa (sem o script_creditos_ibscbs_presumido, zero)
	const presumido = e.presumido ? `IFNULL(D.PRESUMIDO_${ibs ? 'IBS' : 'CBS'}, 0)` : '0';
	const estorno = 'IFNULL(E.VALOR, 0)';
	const o = (c) => `IFNULL(O.${c}, 0)`;
	const esperado = `(CASE WHEN D.CANCELADO = 'S' OR D.SEM_DIREITO_MANUAL = 'S' THEN 0 WHEN D.TIPO <> 'AQUISICAO' OR D.NOTA IS NULL THEN ${o('APURADO')} - ${o('INAPROPRIAVEL')}
		ELSE GREATEST(0, ${destacado} + ${presumido} - ${semDireito} - ${estorno}) END)`;
	const diferenca = `(${o('APURADO')} - ${o('INAPROPRIAVEL')} - ${esperado})`;
	const coberto = `EXISTS (SELECT 1 FROM ${PRI}.credito_ibscbs_consulta Q WHERE Q.CNPJ_BASE = D.CNPJ_BASE AND Q.TRIBUTO = '${ibs ? 'IBS' : 'CBS'}' AND Q.SITUACAO = 'CONCLUIDA' AND D.EMISSAO BETWEEN Q.COBRE_DE AND Q.COBRE_ATE)`;
	const exigir = e.parametro ? "IFNULL(PAR.credito_ibscbs_exigir_extincao, 'S')" : "'S'";
	// A parte sem direito por uso pessoal não é conhecida pela Receita: a diferença igual a ela não é divergência
	const situacao = `(CASE
		WHEN D.CANCELADO = 'S' THEN 'CANCELADO'
		WHEN D.NOTA IS NULL THEN 'FALTA_NO_SAX'
		WHEN D.ORIGEM_XML = 'SEM_XML' THEN 'SEM_XML'
		WHEN D.SEM_DIREITO_MANUAL = 'S' OR (${esperado} = 0 AND (${o('APURADO')} = 0 OR ABS(${diferenca} - ${semDireito}) <= ${TOLERANCIA})) THEN 'SEM_CREDITO'
		WHEN O.DOCUMENTO_ID IS NULL THEN IF(${coberto}, 'FALTA_NA_RECEITA', 'NAO_CONSULTADO')
		WHEN ABS(${diferenca}) > ${TOLERANCIA} AND ABS(${diferenca} - ${semDireito}) > ${TOLERANCIA} THEN 'VALOR_DIFERENTE'
		WHEN ${o('A_APROPRIAR')} > 0 THEN IF(${exigir} = 'S', 'AGUARDANDO_FORNECEDOR', 'A_APROPRIAR')
		ELSE 'CONFERE' END)`;
	const sax = e.nota
		? `(SELECT SUM(${ibs ? 'IFNULL(I.VALOR_IBS_ESTADUAL, 0) + IFNULL(I.VALOR_IBS_MUNICIPAL, 0)' : 'IFNULL(I.VALOR_CBS, 0)'}) FROM ${PRI}.mvto_produtos MP JOIN ${PRI}.mvto_produtos_ibscbs I ON I.MOVIMENTO_PRODUTO_ID = MP.CODIGO WHERE MP.CHAVE_MVTO = D.NOTA AND MP.TIPO = 'F')`
		: '0';
	return {
		destacado, presumido, semDireito: `IF(D.SEM_DIREITO_MANUAL = 'S', ${destacado}, ${semDireito})`, estorno, esperado, diferenca, situacao, exigir, sax: `IFNULL(${sax}, 0)`,
		saxDiferente: `IF(D.NOTA IS NOT NULL AND D.MODELO = '55' AND D.TIPO = 'AQUISICAO' AND D.ORIGEM_XML <> 'SEM_XML' AND ABS(IFNULL(${sax}, 0) - ${destacado}) > ${TOLERANCIA}, 'S', 'N')`,
		apurado: o('APURADO'), inapropriavel: o('INAPROPRIAVEL'), aApropriar: o('A_APROPRIAR'), apropriado: o('APROPRIADO'), utilizado: o('UTILIZADO'), saldo: o('SALDO'),
	};
}

/** FROM da listagem. ESTORNO só abate quando cita uma única nota (CHAVE_REFERENCIADA). */
function origem(tributo, e = {}) {
	const t = ehIbs(tributo) ? 'IBS' : 'CBS';
	const valor = ehIbs(tributo) ? 'DESTACADO_IBS_ESTADUAL + DESTACADO_IBS_MUNICIPAL' : 'DESTACADO_CBS';
	return `FROM ${PRI}.credito_ibscbs_documento D
	LEFT JOIN (SELECT DOCUMENTO_ID, SUM(APURADO) APURADO, SUM(INAPROPRIAVEL) INAPROPRIAVEL, SUM(A_APROPRIAR) A_APROPRIAR, SUM(APROPRIADO) APROPRIADO, SUM(UTILIZADO) UTILIZADO, SUM(SALDO) SALDO, MIN(PERIODO) PERIODO
		FROM ${PRI}.credito_ibscbs_oficial WHERE TRIBUTO = '${t}' GROUP BY DOCUMENTO_ID) O ON O.DOCUMENTO_ID = D.ID
	LEFT JOIN (SELECT CNPJ_BASE, CHAVE_REFERENCIADA, SUM(${valor}) VALOR FROM ${PRI}.credito_ibscbs_documento
		WHERE TIPO = 'ESTORNO' AND CANCELADO = 'N' AND CHAVE_REFERENCIADA IS NOT NULL GROUP BY CNPJ_BASE, CHAVE_REFERENCIADA) E ON E.CHAVE_REFERENCIADA = D.CHAVE AND E.CNPJ_BASE = D.CNPJ_BASE
	LEFT JOIN ${PRI}.empresas EM ON EM.FILIAL = D.FILIAL
	${e.parametro ? `LEFT JOIN ${PRI}.empresa_parametros PAR ON PAR.empresa_id = D.FILIAL` : ''}`;
}

const lista = (obj) => Object.entries(obj).map(([valor, texto]) => ({ valor: String(valor), texto }));

function opcoes() {
	return {
		situacao: lista(SITUACOES), modelo: lista(MODELOS), regime: lista(REGIMES), finalidade: lista(FINALIDADES),
		origem_xml: [{ valor: 'NOTA_LANCADA', texto: 'XML da nota lançada' }, { valor: 'DOCUMENTO_RECEBIDO', texto: 'Documentos fiscais recebidos' }, { valor: 'SEM_XML', texto: 'Sem XML' }],
	};
}

/** Campos do filtro avançado. */
function campos(tributo, e) {
	const x = expressoes(tributo, e);
	const item = (cond) => `IF(EXISTS (SELECT 1 FROM ${PRI}.credito_ibscbs_documento_item I WHERE I.DOCUMENTO_ID = D.ID AND ${cond}), 'S', 'N')`;
	return {
		situacao: { rotulo: 'Situação', grupo: 'Crédito', tipo: 'lista', valorTexto: true, sql: x.situacao },
		destacado: { rotulo: 'Destacado no XML', grupo: 'Crédito', tipo: 'numero', sql: x.destacado },
		presumido: { rotulo: 'Crédito presumido', grupo: 'Crédito', tipo: 'numero', sql: x.presumido },
		sem_direito: { rotulo: 'Sem direito a crédito', grupo: 'Crédito', tipo: 'numero', sql: x.semDireito },
		estorno: { rotulo: 'Estornado (devoluções)', grupo: 'Crédito', tipo: 'numero', sql: x.estorno },
		esperado: { rotulo: 'Crédito esperado', grupo: 'Crédito', tipo: 'numero', sql: x.esperado },
		marcado: { rotulo: 'Marcado sem direito pelo usuário', grupo: 'Crédito', tipo: 'sn', sql: 'D.SEM_DIREITO_MANUAL' },
		uso_pessoal: { rotulo: 'Tem item de uso e consumo pessoal', grupo: 'Crédito', tipo: 'sn', sql: item("I.SEM_DIREITO = 'USO_CONSUMO_PESSOAL'") },
		operacao_sem_credito: { rotulo: 'Tem item isento, imune ou com alíquota zero', grupo: 'Crédito', tipo: 'sn', sql: item("I.SEM_DIREITO = 'OPERACAO_SEM_CREDITO'") },
		monofasico: { rotulo: 'Tem tributação monofásica', grupo: 'Crédito', tipo: 'sn', sql: 'D.MONOFASICO' },
		apurado: { rotulo: 'Apurado', grupo: 'Informado pelo fisco', tipo: 'numero', sql: x.apurado },
		a_apropriar: { rotulo: 'A apropriar', grupo: 'Informado pelo fisco', tipo: 'numero', sql: x.aApropriar },
		apropriado: { rotulo: 'Apropriado', grupo: 'Informado pelo fisco', tipo: 'numero', sql: x.apropriado },
		saldo: { rotulo: 'Saldo disponível', grupo: 'Informado pelo fisco', tipo: 'numero', sql: x.saldo },
		periodo: { rotulo: 'Período de apuração', grupo: 'Informado pelo fisco', tipo: 'data', sql: 'O.PERIODO' },
		emissao: { rotulo: 'Emissão', grupo: 'Nota', tipo: 'data', sql: 'D.EMISSAO' },
		entrada: { rotulo: 'Entrada', grupo: 'Nota', tipo: 'data', sql: 'D.ENTRADA' },
		numero: { rotulo: 'Número', grupo: 'Nota', tipo: 'texto', sql: 'D.NUMERO' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Nota', tipo: 'texto', sql: "IFNULL(D.CHAVE, '')", normalizar: 'documento' },
		modelo: { rotulo: 'Tipo de documento', grupo: 'Nota', tipo: 'lista', valorTexto: true, sql: "IFNULL(D.MODELO, '')" },
		finalidade: { rotulo: 'Finalidade', grupo: 'Nota', tipo: 'lista', valorTexto: true, sql: "IFNULL(CAST(D.FINALIDADE AS CHAR), '')" },
		valor: { rotulo: 'Valor da nota', grupo: 'Nota', tipo: 'numero', sql: 'D.VALOR' },
		origem_xml: { rotulo: 'Origem do XML', grupo: 'Nota', tipo: 'lista', valorTexto: true, sql: 'D.ORIGEM_XML' },
		sax: { rotulo: 'Valor gravado na nota do MaestriaTech', grupo: 'Nota', tipo: 'numero', sql: x.sax },
		sax_diferente: { rotulo: 'Nota do MaestriaTech diferente do XML', grupo: 'Nota', tipo: 'sn', sql: x.saxDiferente },
		emitente: { rotulo: 'Fornecedor (nome)', grupo: 'Fornecedor', tipo: 'texto', sql: 'D.EMITENTE_NOME' },
		emitente_doc: { rotulo: 'CNPJ/CPF do fornecedor', grupo: 'Fornecedor', tipo: 'texto', sql: 'D.EMITENTE_DOC', normalizar: 'documento' },
		regime: { rotulo: 'Regime tributário', grupo: 'Fornecedor', tipo: 'lista', valorTexto: true, sql: "IFNULL(CAST(D.EMITENTE_REGIME AS CHAR), '')" },
		cst: { rotulo: 'CST do IBS/CBS (algum item)', grupo: 'Itens', tipo: 'texto', sql: `IFNULL((SELECT GROUP_CONCAT(DISTINCT I.CST) FROM ${PRI}.credito_ibscbs_documento_item I WHERE I.DOCUMENTO_ID = D.ID), '')` },
		classificacao: { rotulo: 'Classificação tributária (algum item)', grupo: 'Itens', tipo: 'texto', sql: `IFNULL((SELECT GROUP_CONCAT(DISTINCT I.CLASSIFICACAO) FROM ${PRI}.credito_ibscbs_documento_item I WHERE I.DOCUMENTO_ID = D.ID), '')` },
		item: { rotulo: 'Descrição do item no XML', grupo: 'Itens', tipo: 'texto', sql: `IFNULL((SELECT GROUP_CONCAT(I.DESCRICAO SEPARATOR ' | ') FROM ${PRI}.credito_ibscbs_documento_item I WHERE I.DOCUMENTO_ID = D.ID), '')` },
	};
}

/** Colunas da grid. "dado": a listagem já devolve; "sql": só quando a coluna é escolhida. */
function colunas(tributo, e) {
	const x = expressoes(tributo, e);
	return {
		emissao: { rotulo: 'Emissão', grupo: 'Nota', tipo: 'data', padrao: true, dado: 'emissao', ordem: 'emissao' },
		documento: { rotulo: 'Documento', grupo: 'Nota', tipo: 'documento', padrao: true, dado: 'numero', ordem: 'documento' },
		emitente: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'emitente', padrao: true, fixa: true, dado: 'emitente', ordem: 'emitente' },
		valor: { rotulo: 'Valor da nota', grupo: 'Nota', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		destacado: { rotulo: 'No XML', grupo: 'Crédito', tipo: 'moeda', padrao: true, dado: 'destacado', ordem: 'destacado' },
		esperado: { rotulo: 'Crédito esperado', grupo: 'Crédito', tipo: 'moeda', padrao: true, dado: 'esperado', ordem: 'esperado' },
		apropriado: { rotulo: 'Apropriado', grupo: 'Informado pelo fisco', tipo: 'moeda_fisco', padrao: true, dado: 'apropriado', ordem: 'apropriado' },
		a_apropriar: { rotulo: 'A apropriar', grupo: 'Informado pelo fisco', tipo: 'moeda_fisco', padrao: true, dado: 'a_apropriar', ordem: 'a_apropriar' },
		situacao: { rotulo: 'Situação', grupo: 'Crédito', tipo: 'situacao', padrao: true, fixa: true, dado: 'situacao', ordem: 'situacao' },
		empresa: { rotulo: 'Empresa', grupo: 'Nota', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
		entrada: { rotulo: 'Entrada', grupo: 'Nota', tipo: 'data', dado: 'entrada', ordem: 'entrada' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Nota', tipo: 'chave', dado: 'chave', ordem: 'chave' },
		finalidade: { rotulo: 'Finalidade', grupo: 'Nota', tipo: 'texto', dado: 'finalidade_rotulo' },
		origem_xml: { rotulo: 'Origem do XML', grupo: 'Nota', tipo: 'texto', dado: 'origem_xml_rotulo' },
		emitente_doc: { rotulo: 'CNPJ/CPF do fornecedor', grupo: 'Fornecedor', tipo: 'texto', dado: 'emitente_doc', ordem: 'emitente_doc' },
		regime: { rotulo: 'Regime tributário', grupo: 'Fornecedor', tipo: 'texto', dado: 'regime_rotulo' },
		presumido: { rotulo: 'Crédito presumido', grupo: 'Crédito', tipo: 'moeda', dado: 'presumido', ordem: 'presumido' },
		sem_direito: { rotulo: 'Sem direito', grupo: 'Crédito', tipo: 'moeda', dado: 'sem_direito', ordem: 'sem_direito' },
		estorno: { rotulo: 'Estornado', grupo: 'Crédito', tipo: 'moeda', dado: 'estorno', ordem: 'estorno' },
		apurado: { rotulo: 'Apurado', grupo: 'Informado pelo fisco', tipo: 'moeda_fisco', dado: 'apurado', ordem: 'apurado' },
		saldo: { rotulo: 'Saldo disponível', grupo: 'Informado pelo fisco', tipo: 'moeda_fisco', dado: 'saldo', ordem: 'saldo' },
		utilizado: { rotulo: 'Utilizado', grupo: 'Informado pelo fisco', tipo: 'moeda_fisco', dado: 'utilizado', ordem: 'utilizado' },
		periodo: { rotulo: 'Período de apuração', grupo: 'Informado pelo fisco', tipo: 'periodo', dado: 'periodo', ordem: 'periodo' },
		sax: { rotulo: 'Gravado na nota do MaestriaTech', grupo: 'Nota', tipo: 'moeda', sql: x.sax },
		sax_diferente: { rotulo: 'MaestriaTech diferente do XML', grupo: 'Nota', tipo: 'sn', sql: x.saxDiferente },
		motivo: { rotulo: 'Motivo do sem direito', grupo: 'Crédito', tipo: 'texto', dado: 'sem_direito_motivo' },
	};
}

function ordenacoes(tributo, e) {
	const x = expressoes(tributo, e);
	return {
		emissao: 'D.EMISSAO', entrada: 'D.ENTRADA', documento: 'LPAD(D.NUMERO, 20, "0")', emitente: 'D.EMITENTE_NOME', emitente_doc: 'D.EMITENTE_DOC', valor: 'D.VALOR', destacado: x.destacado, presumido: x.presumido, esperado: x.esperado,
		sem_direito: x.semDireito, estorno: x.estorno, apurado: x.apurado, apropriado: x.apropriado, a_apropriar: x.aApropriar, saldo: x.saldo, utilizado: x.utilizado, situacao: x.situacao,
		periodo: 'O.PERIODO', empresa: 'D.FILIAL', chave: 'D.CHAVE',
	};
}

const emSituacao = (...valor) => ({ campo: 'situacao', operador: 'em', valor });
const ATALHOS = [
	{ nome: 'Divergências com o fisco', definicao: { op: 'E', itens: [emSituacao('VALOR_DIFERENTE', 'FALTA_NA_RECEITA', 'FALTA_NO_SAX')] } },
	{ nome: 'Aguardando o pagamento do fornecedor', definicao: { op: 'E', itens: [emSituacao('AGUARDANDO_FORNECEDOR')] } },
	{ nome: 'Notas sem XML', definicao: { op: 'E', itens: [emSituacao('SEM_XML')] } },
	{ nome: 'Nota do MaestriaTech diferente do XML', definicao: { op: 'E', itens: [{ campo: 'sax_diferente', operador: 'sim' }] } },
	{ nome: 'Fornecedores do Simples Nacional', definicao: { op: 'E', itens: [{ campo: 'regime', operador: 'em', valor: ['1', '2', '4'] }] } },
	{ nome: 'Uso e consumo pessoal', definicao: { op: 'E', itens: [{ campo: 'uso_pessoal', operador: 'sim' }] } },
];

module.exports = { PRI, PUB, expressoes, origem, campos, colunas, opcoes, ordenacoes, ATALHOS, ORIGENS_CBS, MODELOS, REGIMES, FINALIDADES };
