const b = require('../baixa/banco');
const filiais = require('../../../utils/filiais_usuario');
const helper = require('../../../utils/helper.util');

/*
 * Contas que o usuário pode conciliar, como o desktop (MOVCONTAS.pas): contas movimento que não são caixa
 * (TIPO_CONTA <> 'C') e ativas (ATIVA 'S' ou 'Z'); quem não é supervisor só vê as contas liberadas para ele em
 * Colaboradores (conta_vendedor). Além disso (regra do SAX Web), só as contas das empresas (filiais) liberadas.
 * Supervisor e acesso restrito: todas as contas das empresas liberadas (todas).
 */

function ehSupervisor(req) {
	return !!(req && (req.restrito || helper.ehSupervisor(req.supervisor)));
}

/** Lista das contas permitidas (com nome, banco, empresa e dados do Open Finance). */
async function contas(req, t = null) {
	const condFilial = await filiais.condicao(req, 'C.FILIAL');
	const sup = ehSupervisor(req);
	return b.consultar(`SELECT C.CODIGO AS codigo, TRIM(C.NOME) AS nome, C.BANCO AS banco, C.AGENCIA AS agencia, C.CONTA AS conta, C.FILIAL AS filial,
		C.TIPO_CONTA AS tipo, C.ATIVA AS ativa, C.ACCTID AS acctid, IFNULL(C.OPEN_FINANCE, 0) AS open_finance,
		DATE_FORMAT(C.OPENFINANCE_SINCRONIZADO_ATE, '%Y-%m-%d') AS of_sincronizado_ate, DATE_FORMAT(C.OPENFINANCE_ULTIMA_SINC, '%Y-%m-%d %H:%i') AS of_ultima_sinc,
		C.OPENFINANCE_SITUACAO AS of_situacao, C.OPENFINANCE_MENSAGEM AS of_mensagem, DATE_FORMAT(C.OPENFINANCE_CONSENTIMENTO_ATE, '%Y-%m-%d') AS of_consentimento_ate,
		C.SALDO_CONCILIADO AS saldo_conciliado_gravado, C.SALDO_SISTEMA AS saldo_sistema_gravado
		FROM ${b.FIN()}.ct_mvto C
		WHERE C.TIPO_CONTA <> 'C' AND C.ATIVA IN ('S', 'Z') ${condFilial}
		${sup ? '' : `AND C.CODIGO IN (SELECT CONTA FROM ${b.FIN()}.conta_vendedor WHERE VENDEDOR = :u)`}
		ORDER BY C.NOME`, { u: Number(req && req.userId) || 0 }, t);
}

/** Uma conta permitida ou null. */
async function conta(req, codigo, t = null) {
	const lista = await contas(req, t);
	return lista.find((c) => Number(c.codigo) === Number(codigo)) || null;
}

module.exports = { contas, conta, ehSupervisor };
