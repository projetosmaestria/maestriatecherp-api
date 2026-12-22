const { PRI, PUB, FIN } = require('./estrutura');
const regras = require('./regras');

/*
 * Expressões SQL da tela Pagamentos de CBS (P = cbs_pagamento, D = DARF ligado, T = título ligado, EM = empresa), filtro
 * avançado (campos) e colunas da grid (colunas). Mantenha os dois catálogos alinhados. A situação é a gravada
 * (regras.situacao, regravada a cada busca, ligação e conferência).
 */

const lista = (obj) => Object.entries(obj).map(([valor, texto]) => ({ valor: String(valor), texto }));
const SITUACOES_DARF = { GERADO: 'Gerado', VENCIDO: 'Vencido', PAGO: 'Pago segundo a Receita', SUBSTITUIDO: 'Substituído' };

/** Expressões SQL (montadas a cada uso: o nome do banco depende da empresa da requisição). */
function expressoes() {
	const item = `${PRI}.cbs_pagamento_item`;
	const nome = `(CASE P.ORIGEM WHEN 'PAGO_PELA_EMPRESA' THEN 'Receita Federal'
		WHEN 'RECOLHIDO_POR_CLIENTE' THEN IFNULL((SELECT MIN(NULLIF(DD.DESTINATARIO_NOME, '')) FROM ${item} I JOIN ${PRI}.debito_cbs_documento DD ON DD.ID = I.DEBITO_DOCUMENTO_ID WHERE I.PAGAMENTO_ID = P.ID), '')
		ELSE IFNULL((SELECT GROUP_CONCAT(DISTINCT CD.EMITENTE_NOME ORDER BY CD.EMITENTE_NOME SEPARATOR ', ') FROM ${item} I JOIN ${PRI}.credito_ibscbs_documento CD ON CD.ID = I.CREDITO_DOCUMENTO_ID
			WHERE I.PAGAMENTO_ID = P.ID AND CD.EMITENTE_NOME <> ''), '') END)`;
	// CNPJ do cliente (quem recolheu) ou do fornecedor (quando é um só)
	const ni = `(CASE P.ORIGEM WHEN 'PAGO_PELA_EMPRESA' THEN '' WHEN 'RECOLHIDO_POR_CLIENTE' THEN IFNULL(P.NI_ADQUIRENTE, '')
		ELSE IFNULL((SELECT IF(COUNT(DISTINCT IFNULL(I.NI_FORNECEDOR, I.NI_CONTRIBUINTE)) = 1, MIN(IFNULL(I.NI_FORNECEDOR, I.NI_CONTRIBUINTE)), '') FROM ${item} I WHERE I.PAGAMENTO_ID = P.ID), '') END)`;
	const periodos = `IFNULL((SELECT GROUP_CONCAT(DISTINCT DATE_FORMAT(I.PERIODO, '%m/%Y') ORDER BY I.PERIODO SEPARATOR ', ') FROM ${item} I WHERE I.PAGAMENTO_ID = P.ID), '')`;
	const periodo = `(SELECT MIN(I.PERIODO) FROM ${item} I WHERE I.PAGAMENTO_ID = P.ID)`;
	const vencimento = `(SELECT MIN(I.VENCIMENTO) FROM ${item} I WHERE I.PAGAMENTO_ID = P.ID)`;
	const notas = `(SELECT COUNT(*) FROM ${item} I WHERE I.PAGAMENTO_ID = P.ID AND I.CHAVE IS NOT NULL)`;
	const chaves = `IFNULL((SELECT GROUP_CONCAT(I.CHAVE ORDER BY I.SEQUENCIAL SEPARATOR ', ') FROM ${item} I WHERE I.PAGAMENTO_ID = P.ID AND I.CHAVE IS NOT NULL), '')`;
	const tituloPago = "IF(T.CODIGO IS NOT NULL AND T.VALOR_PAGO > 0 AND T.DATA_PGTO IS NOT NULL AND T.DATA_PGTO <> '0000-00-00', 'S', 'N')";
	const pendente = `IF(P.SITUACAO IN (${regras.PENDENTES.map((s) => `'${s}'`).join(', ')}), 'S', 'N')`;
	const ligado = "IF(P.DARF_ID IS NOT NULL OR P.PAGAR_ID IS NOT NULL, 'S', 'N')";
	return { nome, ni, periodos, periodo, vencimento, notas, chaves, tituloPago, pendente, ligado };
}

/** FROM da listagem: o pagamento, o DARF e o título ligados e a empresa. */
const origem = () => `FROM ${PRI}.cbs_pagamento P
	LEFT JOIN ${PRI}.cbs_darf D ON D.ID = P.DARF_ID
	LEFT JOIN ${FIN}.ct_pagar T ON T.CODIGO = P.PAGAR_ID
	LEFT JOIN ${PRI}.empresas EM ON EM.FILIAL = P.FILIAL
	LEFT JOIN ${PUB}.cad_vend LV ON LV.CODIGO = P.LIGADO_POR`;

function opcoes() {
	return {
		situacao: lista(regras.SITUACOES), origem: lista(regras.ORIGENS), ligacao: lista(regras.LIGACOES), darf_situacao: lista(SITUACOES_DARF),
		api: lista(regras.APIS),
	};
}

/** Campos do filtro avançado. */
function campos() {
	const X = expressoes();
	return {
		situacao: { rotulo: 'Situação', grupo: 'Pagamento', tipo: 'lista', valorTexto: true, sql: 'P.SITUACAO' },
		pendente: { rotulo: 'Pendente de conferência', grupo: 'Pagamento', tipo: 'sn', sql: X.pendente },
		origem: { rotulo: 'Origem', grupo: 'Pagamento', tipo: 'lista', valorTexto: true, sql: 'P.ORIGEM' },
		api: { rotulo: 'Informado em (API da Receita)', grupo: 'Pagamento', tipo: 'lista', valorTexto: true, sql: 'P.API' },
		numero_darf: { rotulo: 'Número do DARF', grupo: 'Pagamento', tipo: 'texto', sql: 'P.NUMERO_DARF', normalizar: 'digitos' },
		arrecadacao: { rotulo: 'Data de arrecadação', grupo: 'Pagamento', tipo: 'data', sql: 'P.DATA_ARRECADACAO' },
		periodo: { rotulo: 'Período de apuração', grupo: 'Pagamento', tipo: 'data', sql: X.periodo },
		vencimento: { rotulo: 'Vencimento', grupo: 'Pagamento', tipo: 'data', sql: X.vencimento },
		principal: { rotulo: 'Principal', grupo: 'Pagamento', tipo: 'numero', sql: 'P.PRINCIPAL' },
		multa: { rotulo: 'Multa', grupo: 'Pagamento', tipo: 'numero', sql: 'P.MULTA' },
		juros: { rotulo: 'Juros', grupo: 'Pagamento', tipo: 'numero', sql: 'P.JUROS' },
		total: { rotulo: 'Total pago', grupo: 'Pagamento', tipo: 'numero', sql: 'P.TOTAL' },
		nome: { rotulo: 'Cliente ou fornecedor (nome)', grupo: 'Notas', tipo: 'texto', sql: X.nome },
		ni: { rotulo: 'CNPJ do cliente ou do fornecedor', grupo: 'Notas', tipo: 'texto', sql: X.ni, normalizar: 'documento' },
		chave: { rotulo: 'Chave de acesso da nota', grupo: 'Notas', tipo: 'texto', sql: X.chaves, normalizar: 'digitos' },
		notas: { rotulo: 'Quantidade de notas', grupo: 'Notas', tipo: 'numero', sql: X.notas },
		ligado: { rotulo: 'Ligado a DARF ou título', grupo: 'Ligação', tipo: 'sn', sql: X.ligado },
		ligacao: { rotulo: 'Como foi ligado', grupo: 'Ligação', tipo: 'lista', valorTexto: true, sql: "IFNULL(P.LIGACAO, '')" },
		darf_situacao: { rotulo: 'Situação do DARF', grupo: 'Ligação', tipo: 'lista', valorTexto: true, sql: "IFNULL(D.SITUACAO, '')" },
		titulo_pago: { rotulo: 'Título baixado', grupo: 'Ligação', tipo: 'sn', sql: X.tituloPago },
		candidatos: { rotulo: 'Mais de um DARF possível', grupo: 'Ligação', tipo: 'sn', sql: "IF(P.CANDIDATOS IS NULL, 'N', 'S')" },
	};
}

/** Colunas da grid. "dado": a listagem já devolve; "sql": só quando a coluna é escolhida. */
function colunas() {
	const X = expressoes();
	return {
		arrecadacao: { rotulo: 'Arrecadação', grupo: 'Pagamento', tipo: 'data', padrao: true, dado: 'data_arrecadacao', ordem: 'arrecadacao' },
		numero_darf: { rotulo: 'Número do DARF', grupo: 'Pagamento', tipo: 'numero_darf', padrao: true, dado: 'numero_darf', ordem: 'numero_darf' },
		origem: { rotulo: 'Origem', grupo: 'Pagamento', tipo: 'origem', padrao: true, dado: 'origem', ordem: 'origem' },
		nome: { rotulo: 'Cliente ou fornecedor', grupo: 'Notas', tipo: 'nome', padrao: true, dado: 'nome', ordem: 'nome' },
		periodos: { rotulo: 'Períodos', grupo: 'Pagamento', tipo: 'periodos', padrao: true, dado: 'periodos', ordem: 'periodos' },
		total: { rotulo: 'Total pago', grupo: 'Pagamento', tipo: 'moeda', padrao: true, dado: 'total', ordem: 'total' },
		titulo: { rotulo: 'DARF e título', grupo: 'Ligação', tipo: 'titulo', padrao: true, dado: 'pagar_id', ordem: 'titulo' },
		situacao: { rotulo: 'Situação', grupo: 'Pagamento', tipo: 'situacao', padrao: true, fixa: true, dado: 'situacao', ordem: 'situacao' },
		ligacao: { rotulo: 'Como foi ligado', grupo: 'Ligação', tipo: 'ligacao', dado: 'ligacao', ordem: 'ligacao' },
		empresa: { rotulo: 'Empresa', grupo: 'Pagamento', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Pagamento', tipo: 'data', dado: 'vencimento', ordem: 'vencimento' },
		principal: { rotulo: 'Principal', grupo: 'Pagamento', tipo: 'moeda', dado: 'principal', ordem: 'principal' },
		multa: { rotulo: 'Multa', grupo: 'Pagamento', tipo: 'moeda', dado: 'multa', ordem: 'multa' },
		juros: { rotulo: 'Juros', grupo: 'Pagamento', tipo: 'moeda', dado: 'juros', ordem: 'juros' },
		ni: { rotulo: 'CNPJ do cliente ou fornecedor', grupo: 'Notas', tipo: 'texto', dado: 'ni', ordem: 'ni' },
		notas: { rotulo: 'Notas', grupo: 'Notas', tipo: 'numero', dado: 'notas', ordem: 'notas' },
		chaves: { rotulo: 'Chaves de acesso', grupo: 'Notas', tipo: 'texto', sql: X.chaves },
		ligado_por: { rotulo: 'Ligado à mão por', grupo: 'Ligação', tipo: 'texto', sql: "IFNULL(TRIM(LV.NOME), '')" },
	};
}

function ordenacoes() {
	const X = expressoes();
	return {
		arrecadacao: 'P.DATA_ARRECADACAO', numero_darf: 'P.NUMERO_DARF', origem: 'P.ORIGEM', nome: X.nome, periodos: X.periodo, total: 'P.TOTAL', titulo: 'P.PAGAR_ID',
		situacao: 'P.SITUACAO', ligacao: 'P.LIGACAO', empresa: 'P.FILIAL', vencimento: X.vencimento, principal: 'P.PRINCIPAL', multa: 'P.MULTA', juros: 'P.JUROS', ni: X.ni, notas: X.notas,
	};
}

const emSituacao = (...valor) => ({ campo: 'situacao', operador: 'em', valor });
const ATALHOS = [
	{ nome: 'Pagos na Receita com o título em aberto', definicao: { op: 'E', itens: [emSituacao('TITULO_EM_ABERTO')] } },
	{ nome: 'Sem DARF no MaestriaTech ou a conferir', definicao: { op: 'E', itens: [emSituacao('SEM_DARF_NO_SAX', 'A_CONFERIR')] } },
	{ nome: 'Valor diferente', definicao: { op: 'E', itens: [emSituacao('VALOR_DIFERENTE')] } },
	{ nome: 'Recolhidos por clientes com título a receber em aberto', definicao: { op: 'E', itens: [emSituacao('CLIENTE_RECEBER_ABERTO')] } },
	{ nome: 'Recolhidos e não abatidos do fornecedor', definicao: { op: 'E', itens: [emSituacao('NAO_ABATIDO')] } },
	{ nome: 'Com multa ou juros', definicao: { op: 'OU', itens: [{ campo: 'multa', operador: 'maior', valor: 0 }, { campo: 'juros', operador: 'maior', valor: 0 }] } },
];

module.exports = { PRI, PUB, FIN, expressoes, origem, campos, colunas, opcoes, ordenacoes, ATALHOS, SITUACOES_DARF };
