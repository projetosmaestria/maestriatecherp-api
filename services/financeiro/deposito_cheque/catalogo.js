const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos depósitos de cheques (financeiro.depositos "D" com a conta
 * movimento "M", a empresa "E", o plano financeiro "P" e o centro de custo "CC"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');

const SITUACOES = { A: 'A efetuar', D: 'Efetuado' };
const HISTORICO = 'CONVERT(CONVERT(D.HISTORICO USING latin1) USING utf8)';
const data = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;
const EMPRESA = "CONCAT(LPAD(D.FILIAL, 3, '0'), ' - ', COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), TRIM(E.NOME_REDUZ)))";
const QTD_CHEQUES = () => `(SELECT COUNT(*) FROM ${FIN()}.depos_cheques X WHERE X.DEPOSITO = D.CODIGO)`;
// Lançamentos do depósito já conciliados (cada cheque do depósito efetuado tem o seu lançamento de crédito)
const QTD_CONCILIADOS = () => `(SELECT COUNT(*) FROM ${FIN()}.depos_cheques X JOIN ${FIN()}.cheques Y ON Y.CODIGO = X.CHEQUE
	JOIN ${FIN()}.mv_conta Z ON Z.CODIGO = Y.CHAVE_MVTO AND Y.CHAVE_MVTO > 0 WHERE X.DEPOSITO = D.CODIGO AND Z.CONCILIADO = 'S')`;

const FROM = () => `FROM ${FIN()}.depositos D
	LEFT JOIN ${FIN()}.ct_mvto M ON M.CODIGO = D.CONTA
	LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = D.FILIAL
	LEFT JOIN ${PRI()}.plano_financeiro P ON P.CODIGO = D.PLANO_CONTA AND D.PLANO_CONTA > 0
	LEFT JOIN ${PRI()}.centro_custo CC ON CC.CODIGO = D.LIG_ID_CENTROCUSTO AND D.LIG_ID_CENTROCUSTO > 0`;

const OPCOES_SITUACAO = Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto }));

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Código do depósito', grupo: 'Depósito', tipo: 'numero', sql: 'D.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Depósito', tipo: 'lista', valorTexto: true, sql: 'D.SITUACAO' },
		data_deposito: { rotulo: 'Data do depósito', grupo: 'Depósito', tipo: 'data', sql: data('D.DATA_DEPOSITO') },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Depósito', tipo: 'data', sql: data('D.DATA_CADASTRO') },
		valor_total: { rotulo: 'Valor total', grupo: 'Depósito', tipo: 'numero', unidade: 'R$', sql: 'D.VALOR_TOTAL' },
		historico: { rotulo: 'Histórico', grupo: 'Depósito', tipo: 'texto', sql: HISTORICO },
		cheques: { rotulo: 'Quantidade de cheques', grupo: 'Depósito', tipo: 'numero', sql: QTD_CHEQUES() },
		conciliados: { rotulo: 'Lançamentos conciliados', grupo: 'Depósito', tipo: 'numero', sql: QTD_CONCILIADOS(), ajuda: 'Quantos cheques do depósito já têm o crédito conciliado na conta.' },
		conta: { rotulo: 'Conta (código)', grupo: 'Conta e plano', tipo: 'numero', sql: 'D.CONTA' },
		conta_nome: { rotulo: 'Nome da conta', grupo: 'Conta e plano', tipo: 'texto', sql: 'M.NOME' },
		plano: { rotulo: 'Plano financeiro (código)', grupo: 'Conta e plano', tipo: 'numero', sql: 'D.PLANO_CONTA' },
		plano_nome: { rotulo: 'Nome do plano financeiro', grupo: 'Conta e plano', tipo: 'texto', sql: 'P.NOME' },
		centro: { rotulo: 'Centro de custo (código)', grupo: 'Conta e plano', tipo: 'numero', sql: 'D.LIG_ID_CENTROCUSTO' },
		empresa: { rotulo: 'Empresa (código)', grupo: 'Depósito', tipo: 'numero', sql: 'D.FILIAL' },
		cheque_numero: {
			rotulo: 'Número de um cheque do depósito', grupo: 'Cheques', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(TRIM(Y.NUM_CHEQUE)) FROM ${FIN()}.depos_cheques X JOIN ${FIN()}.cheques Y ON Y.CODIGO = X.CHEQUE WHERE X.DEPOSITO = D.CODIGO)`,
		},
		cheque_cliente: {
			rotulo: 'Cliente de um cheque do depósito', grupo: 'Cheques', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(TRIM(Z.NOME)) FROM ${FIN()}.depos_cheques X JOIN ${FIN()}.cheques Y ON Y.CODIGO = X.CHEQUE
				JOIN ${bancoEmpresa.banco('publico')}.cad_clie Z ON Z.CODIGO = Y.CLIENTE WHERE X.DEPOSITO = D.CODIGO)`,
		},
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, data do depósito, situação, empresa, conta,
 * valor, plano) mais a quantidade de cheques. Tipos próprios (desenhados no front): situacao, conta e historico.
 */
function colunas() {
	return {
		situacao: { rotulo: 'Situação', grupo: 'Depósito', tipo: 'situacao', padrao: true, fixa: true, dado: 'situacao', ordem: 'situacao' },
		codigo: { rotulo: 'Cód.', grupo: 'Depósito', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		data_deposito: { rotulo: 'Depósito', grupo: 'Depósito', tipo: 'data', padrao: true, dado: 'data_deposito', ordem: 'data_deposito' },
		conta: { rotulo: 'Conta', grupo: 'Conta e plano', tipo: 'conta', padrao: true, fixa: true, dado: 'conta_nome', ordem: 'conta' },
		cheques: { rotulo: 'Cheques', grupo: 'Depósito', tipo: 'numero', padrao: true, dado: 'cheques', ordem: 'cheques' },
		valor_total: { rotulo: 'Valor', grupo: 'Depósito', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
		plano: { rotulo: 'Plano financeiro', grupo: 'Conta e plano', tipo: 'texto', padrao: true, dado: 'plano_texto', ordem: 'plano' },
		empresa: { rotulo: 'Empresa', grupo: 'Depósito', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },

		data_cadastro: { rotulo: 'Cadastro', grupo: 'Depósito', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		historico: { rotulo: 'Histórico', grupo: 'Depósito', tipo: 'historico', dado: 'historico' },
		centro: { rotulo: 'Centro de custo', grupo: 'Conta e plano', tipo: 'texto', dado: 'centro_texto' },
		conciliados: { rotulo: 'Conciliados', grupo: 'Depósito', tipo: 'numero', sql: QTD_CONCILIADOS() },
	};
}

const ORDENACOES = {
	situacao: 'D.SITUACAO', codigo: 'D.CODIGO', data_deposito: 'D.DATA_DEPOSITO', data_cadastro: 'D.DATA_CADASTRO', conta: 'M.NOME',
	valor_total: 'D.VALOR_TOTAL', plano: 'P.NOME', empresa: 'D.FILIAL', cheques: 'cheques',
};

const ATALHOS = [
	{ nome: 'A efetuar', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Efetuados com crédito ainda não conciliado', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['D'] }, { campo: 'conciliados', operador: 'igual', valor: 0 }] } },
	{ nome: 'Depositados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_deposito', operador: 'ultimos_dias', valor: 30 }] } },
];

module.exports = { SITUACOES, OPCOES_SITUACAO, HISTORICO, EMPRESA, QTD_CHEQUES, QTD_CONCILIADOS, FROM, data, campos, colunas, ORDENACOES, ATALHOS };
