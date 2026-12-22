const { PRI, PUB } = require('./estrutura');
const { SITUACOES, TOLERANCIA, NAO_PENDENTES, MODELOS, FINALIDADES, ORIGENS } = require('./regras');

/*
 * Expressões SQL da tela de débitos (D = debito_cbs_documento, O = soma do que a Receita informou por documento), filtro
 * avançado (campos) e colunas da grid (colunas). Mantenha os dois catálogos alinhados. A situação é a mesma conta de
 * regras.situacao (os testes conferem as duas).
 */

const o = (c) => `IFNULL(O.${c}, 0)`;

/** Expressões SQL (montadas a cada uso: o nome do banco depende da empresa da requisição). */
function expressoes() {
	const coberto = `EXISTS (SELECT 1 FROM ${PRI}.debito_cbs_consulta Q WHERE Q.CNPJ_BASE = D.CNPJ_BASE AND Q.SITUACAO = 'CONCLUIDA' AND D.EMISSAO BETWEEN Q.COBRE_DE AND Q.COBRE_ATE)`;
	const situacao = `(CASE
		WHEN D.ORIGEM_LINHA = 'RECEITA' THEN IF(${o('NORMAIS')} > 0, 'NAO_EMITIDA_SAX', 'AJUSTE_RECEITA')
		WHEN D.CANCELADO = 'S' THEN IF(${o('SALDO_DEVEDOR')} > ${TOLERANCIA}, 'CANCELADA_COM_DEBITO', 'CANCELADA')
		WHEN D.ORIGEM_XML = 'SEM_XML' THEN IF(${o('EXCEDENTE')} > 0, 'INCONSISTENCIA', 'SEM_XML')
		WHEN ${o('EXCEDENTE')} > 0 THEN 'INCONSISTENCIA'
		WHEN O.DOCUMENTO_ID IS NULL THEN IF(D.DESTACADO_CBS <= 0, 'SEM_CBS', IF(${coberto}, 'FALTA_NA_RECEITA', 'NAO_CONSULTADO'))
		WHEN ABS(${o('APURADO')} - D.DESTACADO_CBS) > ${TOLERANCIA} THEN 'VALOR_DIFERENTE'
		ELSE 'CONFERE' END)`;
	const justificado = `IF(D.JUSTIFICADO = 'S' AND D.JUSTIFICADO_SITUACAO = ${situacao}, 'S', 'N')`;
	const pendente = `IF(${situacao} NOT IN (${NAO_PENDENTES.map((s) => `'${s}'`).join(', ')}) AND ${justificado} = 'N', 'S', 'N')`;
	const diferenca = `IF(O.DOCUMENTO_ID IS NULL OR D.ORIGEM_LINHA = 'RECEITA', 0, ${o('APURADO')} - D.DESTACADO_CBS)`;
	const saxDiferente = `IF(D.SAX_CBS IS NOT NULL AND D.ORIGEM_XML <> 'SEM_XML' AND ABS(D.SAX_CBS - D.DESTACADO_CBS) > ${TOLERANCIA}, 'S', 'N')`;
	const destinatario = "IF(D.DESTINATARIO_NOME = '' AND D.MODELO = '65', 'Consumidor não identificado', D.DESTINATARIO_NOME)";
	// Recolhido pelo cliente direto à Receita (Pagamentos de CBS): itens com a chave do documento
	const recolhidos = `FROM ${PRI}.cbs_pagamento_item RI JOIN ${PRI}.cbs_pagamento RP ON RP.ID = RI.PAGAMENTO_ID
		WHERE RP.ORIGEM = 'RECOLHIDO_POR_CLIENTE' AND RP.CNPJ_BASE = D.CNPJ_BASE AND RI.CHAVE = D.CHAVE`;
	const recolhidoCliente = `IF(D.CHAVE IS NOT NULL AND EXISTS (SELECT 1 ${recolhidos}), 'S', 'N')`;
	const recolhidoValor = `IFNULL((SELECT SUM(RI.TOTAL) ${recolhidos}), 0)`;

	return {
		situacao, justificado, pendente, diferenca, saxDiferente, destinatario, coberto, recolhidos, recolhidoCliente, recolhidoValor,
		apurado: o('APURADO'), extinto: o('EXTINTO'), suspenso: o('SUSPENSO'), inexigivel: o('INEXIGIVEL'), pgtoAntecipado: o('PGTO_ANTECIPADO'), saldo: o('SALDO_DEVEDOR'), excedente: o('EXCEDENTE'),
	};
}

/** FROM da listagem: o documento, a soma do que a Receita informou e a empresa. */
const origem = () => `FROM ${PRI}.debito_cbs_documento D
	LEFT JOIN (SELECT DOCUMENTO_ID, SUM(APURADO) APURADO, SUM(EXCEDENTE) EXCEDENTE, SUM(INEXIGIVEL) INEXIGIVEL, SUM(SUSPENSO) SUSPENSO, SUM(PGTO_ANTECIPADO) PGTO_ANTECIPADO,
			SUM(EXTINTO) EXTINTO, SUM(SALDO_DEVEDOR) SALDO_DEVEDOR, SUM(ORIGEM = 0) NORMAIS, MIN(PERIODO) PERIODO, GROUP_CONCAT(DISTINCT IF(ORIGEM <> 0, ORIGEM, NULL) ORDER BY ORIGEM) AJUSTES
		FROM ${PRI}.debito_cbs_oficial GROUP BY DOCUMENTO_ID) O ON O.DOCUMENTO_ID = D.ID
	LEFT JOIN ${PRI}.empresas EM ON EM.FILIAL = D.FILIAL`;

const lista = (obj) => Object.entries(obj).map(([valor, texto]) => ({ valor: String(valor), texto }));

function opcoes() {
	return {
		situacao: lista(SITUACOES), modelo: lista(MODELOS), finalidade: lista(FINALIDADES),
		origem_xml: [{ valor: 'NOTA_LANCADA', texto: 'XML do documento emitido' }, { valor: 'SEM_XML', texto: 'Sem XML' }],
		origem_linha: [{ valor: 'SAX', texto: 'Emitido pelo MaestriaTech' }, { valor: 'RECEITA', texto: 'Só na Receita' }],
		ajuste: Object.entries(ORIGENS).filter(([k]) => Number(k) !== 0).map(([k, v]) => ({ valor: String(k), texto: `${v[1]} (${k})` })),
	};
}

/** Sem a estrutura dos pagamentos de CBS (e.pagamentos === false), o "recolhido pelo cliente" sai dos catálogos. */
const semPagamentos = (e) => !!e && e.pagamentos === false;

/** Campos do filtro avançado. e: estrutura do banco (opcional). */
function campos(e = null) {
	const { situacao, pendente, justificado, diferenca, saxDiferente, ...X } = expressoes();
	const c = {
		situacao: { rotulo: 'Situação', grupo: 'Débito', tipo: 'lista', valorTexto: true, sql: situacao },
		pendente: { rotulo: 'Pendente de conferência', grupo: 'Débito', tipo: 'sn', sql: pendente },
		justificado: { rotulo: 'Divergência justificada', grupo: 'Débito', tipo: 'sn', sql: justificado },
		destacado: { rotulo: 'CBS no XML', grupo: 'Débito', tipo: 'numero', sql: 'D.DESTACADO_CBS' },
		diferenca: { rotulo: 'Diferença (Receita − XML)', grupo: 'Débito', tipo: 'numero', sql: diferenca },
		apurado: { rotulo: 'Apurado', grupo: 'Informado pela Receita', tipo: 'numero', sql: X.apurado },
		extinto: { rotulo: 'Extinto (compensado ou pago)', grupo: 'Informado pela Receita', tipo: 'numero', sql: X.extinto },
		saldo: { rotulo: 'Saldo devedor', grupo: 'Informado pela Receita', tipo: 'numero', sql: X.saldo },
		suspenso: { rotulo: 'Suspenso', grupo: 'Informado pela Receita', tipo: 'numero', sql: X.suspenso },
		inexigivel: { rotulo: 'Inexigível', grupo: 'Informado pela Receita', tipo: 'numero', sql: X.inexigivel },
		pgto_antecipado: { rotulo: 'Pagamento antecipado', grupo: 'Informado pela Receita', tipo: 'numero', sql: X.pgtoAntecipado },
		excedente: { rotulo: 'Excedente não processado', grupo: 'Informado pela Receita', tipo: 'numero', sql: X.excedente },
		periodo: { rotulo: 'Período de apuração', grupo: 'Informado pela Receita', tipo: 'data', sql: 'O.PERIODO' },
		ajuste: {
			rotulo: 'Ajuste da Receita (origem)', grupo: 'Informado pela Receita', tipo: 'lista', sql: "IFNULL(O.AJUSTES, '')", semValor: 'O.AJUSTES IS NULL',
			emLista: (valores) => `EXISTS (SELECT 1 FROM ${PRI}.debito_cbs_oficial OA WHERE OA.DOCUMENTO_ID = D.ID AND OA.ORIGEM IN (${valores}))`,
		},
		origem_linha: { rotulo: 'Onde o documento existe', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: 'D.ORIGEM_LINHA' },
		emissao: { rotulo: 'Emissão', grupo: 'Documento', tipo: 'data', sql: 'D.EMISSAO' },
		numero: { rotulo: 'Número', grupo: 'Documento', tipo: 'texto', sql: 'D.NUMERO' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Documento', tipo: 'texto', sql: "IFNULL(D.CHAVE, '')", normalizar: 'documento' },
		modelo: { rotulo: 'Tipo de documento', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: "IFNULL(D.MODELO, '')" },
		finalidade: { rotulo: 'Finalidade', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: "IFNULL(CAST(D.FINALIDADE AS CHAR), '')" },
		valor: { rotulo: 'Valor do documento', grupo: 'Documento', tipo: 'numero', sql: 'D.VALOR' },
		cancelado: { rotulo: 'Cancelado no MaestriaTech', grupo: 'Documento', tipo: 'sn', sql: 'D.CANCELADO' },
		origem_xml: { rotulo: 'XML no MaestriaTech', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: 'D.ORIGEM_XML' },
		sax: { rotulo: 'CBS gravada nos itens do MaestriaTech', grupo: 'Documento', tipo: 'numero', sql: 'IFNULL(D.SAX_CBS, 0)' },
		sax_diferente: { rotulo: 'Itens do MaestriaTech diferentes do XML', grupo: 'Documento', tipo: 'sn', sql: saxDiferente },
		destinatario: { rotulo: 'Cliente ou tomador (nome)', grupo: 'Cliente', tipo: 'texto', sql: 'D.DESTINATARIO_NOME' },
		destinatario_doc: { rotulo: 'CNPJ/CPF do cliente ou tomador', grupo: 'Cliente', tipo: 'texto', sql: 'D.DESTINATARIO_DOC', normalizar: 'documento' },
		recolhido_cliente: { rotulo: 'Recolhido pelo cliente', grupo: 'Cliente', tipo: 'sn', sql: X.recolhidoCliente },
	};
	if (semPagamentos(e)) delete c.recolhido_cliente;
	return c;
}

/** Colunas da grid. "dado": a listagem já devolve; "sql": só quando a coluna é escolhida. e: estrutura (opcional). */
function colunas(e = null) {
	const { saxDiferente, recolhidoValor } = expressoes();
	const c = {
		emissao: { rotulo: 'Emissão', grupo: 'Documento', tipo: 'data', padrao: true, dado: 'emissao', ordem: 'emissao' },
		documento: { rotulo: 'Documento', grupo: 'Documento', tipo: 'documento', padrao: true, dado: 'numero', ordem: 'documento' },
		destinatario: { rotulo: 'Cliente ou tomador', grupo: 'Cliente', tipo: 'destinatario', padrao: true, fixa: true, dado: 'destinatario', ordem: 'destinatario' },
		valor: { rotulo: 'Valor do documento', grupo: 'Documento', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		destacado: { rotulo: 'CBS no XML', grupo: 'Débito', tipo: 'moeda', padrao: true, dado: 'destacado', ordem: 'destacado' },
		apurado: { rotulo: 'Apurado pela Receita', grupo: 'Informado pela Receita', tipo: 'moeda_receita', padrao: true, dado: 'apurado', ordem: 'apurado' },
		saldo: { rotulo: 'Saldo devedor', grupo: 'Informado pela Receita', tipo: 'moeda_receita', padrao: true, dado: 'saldo', ordem: 'saldo' },
		situacao: { rotulo: 'Situação', grupo: 'Débito', tipo: 'situacao', padrao: true, fixa: true, dado: 'situacao', ordem: 'situacao' },
		empresa: { rotulo: 'Empresa', grupo: 'Documento', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Documento', tipo: 'chave', dado: 'chave', ordem: 'chave' },
		finalidade: { rotulo: 'Finalidade', grupo: 'Documento', tipo: 'texto', dado: 'finalidade_rotulo' },
		destinatario_doc: { rotulo: 'CNPJ/CPF do cliente', grupo: 'Cliente', tipo: 'texto', dado: 'destinatario_doc', ordem: 'destinatario_doc' },
		diferenca: { rotulo: 'Diferença', grupo: 'Débito', tipo: 'moeda_receita', dado: 'diferenca', ordem: 'diferenca' },
		extinto: { rotulo: 'Extinto', grupo: 'Informado pela Receita', tipo: 'moeda_receita', dado: 'extinto', ordem: 'extinto' },
		suspenso: { rotulo: 'Suspenso', grupo: 'Informado pela Receita', tipo: 'moeda_receita', dado: 'suspenso', ordem: 'suspenso' },
		inexigivel: { rotulo: 'Inexigível', grupo: 'Informado pela Receita', tipo: 'moeda_receita', dado: 'inexigivel', ordem: 'inexigivel' },
		pgto_antecipado: { rotulo: 'Pagamento antecipado', grupo: 'Informado pela Receita', tipo: 'moeda_receita', dado: 'pgto_antecipado', ordem: 'pgto_antecipado' },
		excedente: { rotulo: 'Excedente', grupo: 'Informado pela Receita', tipo: 'moeda_receita', dado: 'excedente', ordem: 'excedente' },
		periodo: { rotulo: 'Período de apuração', grupo: 'Informado pela Receita', tipo: 'periodo', dado: 'periodo', ordem: 'periodo' },
		ajustes: { rotulo: 'Ajustes da Receita', grupo: 'Informado pela Receita', tipo: 'texto', dado: 'ajustes_rotulo' },
		sax: { rotulo: 'CBS nos itens do MaestriaTech', grupo: 'Documento', tipo: 'moeda', sql: 'D.SAX_CBS' },
		sax_diferente: { rotulo: 'Itens do MaestriaTech diferentes do XML', grupo: 'Documento', tipo: 'sn', sql: saxDiferente },
		justificativa: { rotulo: 'Justificativa', grupo: 'Débito', tipo: 'texto', dado: 'justificativa' },
		recolhido_cliente: { rotulo: 'Recolhido pelo cliente', grupo: 'Cliente', tipo: 'moeda', sql: recolhidoValor },
	};
	if (semPagamentos(e)) delete c.recolhido_cliente;
	return c;
}

function ordenacoes() {
	const X = expressoes();
	return {
	emissao: 'D.EMISSAO', documento: 'LPAD(D.NUMERO, 20, "0")', destinatario: 'D.DESTINATARIO_NOME', destinatario_doc: 'D.DESTINATARIO_DOC', valor: 'D.VALOR', destacado: 'D.DESTACADO_CBS',
	apurado: X.apurado, saldo: X.saldo, extinto: X.extinto, suspenso: X.suspenso, inexigivel: X.inexigivel, pgto_antecipado: X.pgtoAntecipado, excedente: X.excedente,
	diferenca: X.diferenca, situacao: X.situacao, periodo: 'O.PERIODO', empresa: 'D.FILIAL', chave: 'D.CHAVE',
	};
}

const emSituacao = (...valor) => ({ campo: 'situacao', operador: 'em', valor });
const ATALHOS = [
	{ nome: 'Divergências com a Receita', definicao: { op: 'E', itens: [emSituacao('VALOR_DIFERENTE', 'INCONSISTENCIA', 'CANCELADA_COM_DEBITO', 'FALTA_NA_RECEITA', 'NAO_EMITIDA_SAX')] } },
	{ nome: 'Canceladas no MaestriaTech com débito', definicao: { op: 'E', itens: [emSituacao('CANCELADA_COM_DEBITO')] } },
	{ nome: 'Não emitidas pelo MaestriaTech', definicao: { op: 'E', itens: [emSituacao('NAO_EMITIDA_SAX')] } },
	{ nome: 'Com saldo devedor', definicao: { op: 'E', itens: [{ campo: 'saldo', operador: 'maior', valor: 0 }] } },
	{ nome: 'Divergências justificadas', definicao: { op: 'E', itens: [{ campo: 'justificado', operador: 'sim' }] } },
	{ nome: 'Itens do MaestriaTech diferentes do XML', definicao: { op: 'E', itens: [{ campo: 'sax_diferente', operador: 'sim' }] } },
];

module.exports = { PRI, PUB, expressoes, origem, campos, colunas, opcoes, ordenacoes, ATALHOS };
