const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos descontos de cheques (financeiro.desc_cheques "D" com a conta
 * movimento "M", a empresa "E", o fornecedor "F" (o banco ou a factoring), o cliente dos cheques de entrada "CL" e o
 * centro de custo "CC"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const SITUACOES = { A: 'Aberto', D: 'Descontado' };
const HISTORICO = 'CONVERT(CONVERT(D.HISTORICO USING latin1) USING utf8)';
const data = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;
const EMPRESA = "CONCAT(LPAD(D.FILIAL, 3, '0'), ' - ', COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), TRIM(E.NOME_REDUZ)))";
const FORNECEDOR = "COALESCE(NULLIF(TRIM(F.NOME_FANTASIA), ''), TRIM(F.RAZAO_SOCIAL))";
const QTD_CHEQUES = () => `(SELECT COUNT(*) FROM ${FIN()}.sai_desc X WHERE X.COD_DESC = D.CODIGO)`;
// Total dos cheques do desconto (a coluna do desktop apontava para um campo inexistente e ficava vazia)
const TOTAL_CHEQUES = () => `(SELECT IFNULL(SUM(Y.VALOR), 0) FROM ${FIN()}.sai_desc X JOIN ${FIN()}.cheques Y ON Y.CODIGO = X.COD_CHEQUE WHERE X.COD_DESC = D.CODIGO)`;
// Juros: a soma dos juros dos cheques (VALOR_JUROS do cabeçalho fica nulo nos descontos alterados pelo desktop)
const JUROS = () => `(SELECT IFNULL(SUM(X.VALOR_JUROS), 0) FROM ${FIN()}.sai_desc X WHERE X.COD_DESC = D.CODIGO)`;
const ENCARGOS = () => `(${JUROS()} + D.VALOR_IOF + D.VALOR_TARIFAS)`;
const ENTRADA = () => `(SELECT IFNULL(SUM(X.VALOR), 0) FROM ${FIN()}.ent_desc X WHERE X.COD_DESC = D.CODIGO)`;
const TOTAL_ENTRADA = () => `(D.VALOR_DINHEIRO + ${ENTRADA()})`;
const QTD_CANCELADOS = () => `(SELECT COUNT(*) FROM ${FIN()}.sai_desc X WHERE X.COD_DESC = D.CODIGO AND X.DATA_CANCEL > '1900-01-01')`;
// Créditos do desconto já conciliados na conta (crédito de cada cheque ou o crédito único com cheques de entrada)
const QTD_CONCILIADOS = () => `((SELECT COUNT(*) FROM ${FIN()}.sai_desc X JOIN ${FIN()}.cheques Y ON Y.CODIGO = X.COD_CHEQUE
	JOIN ${FIN()}.mv_conta Z ON Z.CODIGO = Y.CHAVE_MVTO AND Y.CHAVE_MVTO > 0 WHERE X.COD_DESC = D.CODIGO AND Z.CONCILIADO = 'S')
	+ (SELECT COUNT(*) FROM ${FIN()}.mv_conta Z WHERE Z.CODIGO = D.MOVIMENTO AND D.MOVIMENTO > 0 AND Z.CONCILIADO = 'S'))`;

const FROM = () => `FROM ${FIN()}.desc_cheques D
	LEFT JOIN ${FIN()}.ct_mvto M ON M.CODIGO = D.CONTA
	LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = D.FILIAL
	LEFT JOIN ${PUB()}.cad_forn F ON F.CODIGO = D.FORNECEDOR AND D.FORNECEDOR > 0
	LEFT JOIN ${PUB()}.cad_clie CL ON CL.CODIGO = D.CLIENTE AND D.CLIENTE > 0
	LEFT JOIN ${PRI()}.centro_custo CC ON CC.CODIGO = D.LIG_ID_CENTROCUSTO AND D.LIG_ID_CENTROCUSTO > 0`;

const OPCOES_SITUACAO = Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto }));

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Código do desconto', grupo: 'Desconto', tipo: 'numero', sql: 'D.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Desconto', tipo: 'lista', valorTexto: true, sql: 'D.SITUACAO' },
		data_desconto: { rotulo: 'Data do desconto', grupo: 'Desconto', tipo: 'data', sql: data('D.DATA_DESCONTO') },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Desconto', tipo: 'data', sql: data('D.DATA_CADASTRO') },
		data_efetivacao: { rotulo: 'Data da efetivação', grupo: 'Desconto', tipo: 'data', sql: data('D.DATA_EFETIVACAO') },
		historico: { rotulo: 'Histórico', grupo: 'Desconto', tipo: 'texto', sql: HISTORICO },
		empresa: { rotulo: 'Empresa (código)', grupo: 'Desconto', tipo: 'numero', sql: 'D.FILIAL' },
		total_cheques: { rotulo: 'Total dos cheques', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: TOTAL_CHEQUES() },
		juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: JUROS() },
		iof: { rotulo: 'IOF', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'D.VALOR_IOF' },
		tarifas: { rotulo: 'Outras tarifas', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'D.VALOR_TARIFAS' },
		encargos: { rotulo: 'Juros e outros (juros + IOF + tarifas)', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: ENCARGOS() },
		dinheiro: { rotulo: 'Valor em dinheiro', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'D.VALOR_DINHEIRO' },
		entrada: { rotulo: 'Valor dos cheques de entrada', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: ENTRADA(), ajuda: 'Cheques de terceiros que o banco ou a factoring entregou como parte do pagamento.' },
		cheques: { rotulo: 'Quantidade de cheques', grupo: 'Cheques', tipo: 'numero', sql: QTD_CHEQUES() },
		cancelados: { rotulo: 'Cheques com o desconto cancelado', grupo: 'Cheques', tipo: 'numero', sql: QTD_CANCELADOS(), ajuda: 'Cheques devolvidos pelo banco depois do desconto (Cancelar desconto / efetuar devolução).' },
		conciliados: { rotulo: 'Créditos conciliados', grupo: 'Desconto', tipo: 'numero', sql: QTD_CONCILIADOS(), ajuda: 'Quantos créditos do desconto já estão conciliados na conta.' },
		conta: { rotulo: 'Conta (código)', grupo: 'Conta e plano', tipo: 'numero', sql: 'D.CONTA' },
		conta_nome: { rotulo: 'Nome da conta', grupo: 'Conta e plano', tipo: 'texto', sql: 'M.NOME' },
		plano_dinheiro: { rotulo: 'Plano financeiro do dinheiro (código)', grupo: 'Conta e plano', tipo: 'numero', sql: 'D.CONTA_ENTRADA' },
		centro: { rotulo: 'Centro de custo (código)', grupo: 'Conta e plano', tipo: 'numero', sql: 'D.LIG_ID_CENTROCUSTO' },
		fornecedor: { rotulo: 'Fornecedor (código)', grupo: 'Fornecedor e cliente', tipo: 'numero', sql: 'IFNULL(D.FORNECEDOR, 0)' },
		fornecedor_nome: { rotulo: 'Nome do fornecedor', grupo: 'Fornecedor e cliente', tipo: 'texto', sql: `CONCAT_WS(' ', F.RAZAO_SOCIAL, F.NOME_FANTASIA)` },
		cliente: { rotulo: 'Cliente dos cheques de entrada (código)', grupo: 'Fornecedor e cliente', tipo: 'numero', sql: 'IFNULL(D.CLIENTE, 0)' },
		cheque_numero: {
			rotulo: 'Número de um cheque do desconto', grupo: 'Cheques', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(TRIM(Y.NUM_CHEQUE)) FROM ${FIN()}.sai_desc X JOIN ${FIN()}.cheques Y ON Y.CODIGO = X.COD_CHEQUE WHERE X.COD_DESC = D.CODIGO)`,
		},
		cheque_cliente: {
			rotulo: 'Cliente de um cheque do desconto', grupo: 'Cheques', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(TRIM(Z.NOME)) FROM ${FIN()}.sai_desc X JOIN ${FIN()}.cheques Y ON Y.CODIGO = X.COD_CHEQUE
				JOIN ${PUB()}.cad_clie Z ON Z.CODIGO = Y.CLIENTE WHERE X.COD_DESC = D.CODIGO)`,
		},
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, datas de cadastro, desconto e efetivação, situação,
 * total dos cheques, juros e outros, total de entrada) mais o fornecedor e a conta. Tipos próprios (desenhados no
 * front): situacao, conta, fornecedor e historico.
 */
function colunas() {
	return {
		situacao: { rotulo: 'Situação', grupo: 'Desconto', tipo: 'situacao', padrao: true, fixa: true, dado: 'situacao', ordem: 'situacao' },
		codigo: { rotulo: 'Cód.', grupo: 'Desconto', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		data_desconto: { rotulo: 'Desconto', grupo: 'Desconto', tipo: 'data', padrao: true, dado: 'data_desconto', ordem: 'data_desconto' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor e cliente', tipo: 'fornecedor', padrao: true, dado: 'fornecedor_nome', ordem: 'fornecedor' },
		conta: { rotulo: 'Conta', grupo: 'Conta e plano', tipo: 'conta', padrao: true, fixa: true, dado: 'conta_nome', ordem: 'conta' },
		total_cheques: { rotulo: 'Total dos cheques', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total_cheques', ordem: 'total_cheques' },
		encargos: { rotulo: 'Juros e outros', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'encargos', ordem: 'encargos' },
		total_entrada: { rotulo: 'Total (entrada)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total_entrada', ordem: 'total_entrada' },
		data_efetivacao: { rotulo: 'Efetivação', grupo: 'Desconto', tipo: 'data', padrao: true, dado: 'data_efetivacao', ordem: 'data_efetivacao' },

		data_cadastro: { rotulo: 'Cadastro', grupo: 'Desconto', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		cheques: { rotulo: 'Cheques', grupo: 'Cheques', tipo: 'numero', dado: 'cheques', ordem: 'cheques' },
		juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'moeda', dado: 'juros' },
		iof: { rotulo: 'IOF', grupo: 'Valores', tipo: 'moeda', dado: 'iof' },
		tarifas: { rotulo: 'Outras tarifas', grupo: 'Valores', tipo: 'moeda', dado: 'tarifas' },
		dinheiro: { rotulo: 'Valor em dinheiro', grupo: 'Valores', tipo: 'moeda', dado: 'dinheiro', ordem: 'dinheiro' },
		entrada: { rotulo: 'Cheques de entrada', grupo: 'Valores', tipo: 'moeda', dado: 'entrada' },
		empresa: { rotulo: 'Empresa', grupo: 'Desconto', tipo: 'texto', dado: 'empresa', ordem: 'empresa' },
		historico: { rotulo: 'Histórico', grupo: 'Desconto', tipo: 'historico', dado: 'historico' },
		centro: { rotulo: 'Centro de custo', grupo: 'Conta e plano', tipo: 'texto', dado: 'centro_texto' },
		cancelados: { rotulo: 'Cancelados', grupo: 'Cheques', tipo: 'numero', sql: QTD_CANCELADOS() },
		conciliados: { rotulo: 'Conciliados', grupo: 'Desconto', tipo: 'numero', sql: QTD_CONCILIADOS() },
	};
}

const ORDENACOES = {
	situacao: 'D.SITUACAO', codigo: 'D.CODIGO', data_desconto: 'D.DATA_DESCONTO', data_cadastro: 'D.DATA_CADASTRO', data_efetivacao: 'D.DATA_EFETIVACAO',
	conta: 'M.NOME', fornecedor: FORNECEDOR, empresa: 'D.FILIAL', cheques: 'cheques', total_cheques: 'total_cheques', encargos: 'encargos',
	total_entrada: 'total_entrada', dinheiro: 'D.VALOR_DINHEIRO',
};

const ATALHOS = [
	{ nome: 'Abertos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Descontados com cheque devolvido', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['D'] }, { campo: 'cancelados', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com cheques de entrada', definicao: { op: 'E', itens: [{ campo: 'entrada', operador: 'maior', valor: 0 }] } },
	{ nome: 'Descontados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_desconto', operador: 'ultimos_dias', valor: 30 }] } },
];

module.exports = {
	SITUACOES, OPCOES_SITUACAO, HISTORICO, EMPRESA, FORNECEDOR, QTD_CHEQUES, TOTAL_CHEQUES, JUROS, ENCARGOS, ENTRADA, TOTAL_ENTRADA, QTD_CANCELADOS,
	QTD_CONCILIADOS, FROM, data, campos, colunas, ORDENACOES, ATALHOS,
};
