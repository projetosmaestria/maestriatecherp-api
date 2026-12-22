const bancoEmpresa = require('../../../utils/banco_empresa');
const b = require('../dfe/banco');

/*
 * O que o banco da empresa atual tem para o painel e os alertas da CBS: as tabelas e colunas do script_painel_cbs e as
 * das telas de origem (créditos, débitos, DARF e pagamentos). Sem uma tela, o bloco dela fica vazio ("sem_script").
 */

class ErroPainel extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const FIN = bancoEmpresa.banco('financeiro');
const SEM_SCRIPT = 'O banco desta empresa ainda não recebeu a atualização do painel da CBS (script_painel_cbs). Fale com o suporte da MaestriaTech.';

const guardado = bancoEmpresa.porEmpresa(() => ({ valor: null }));

async function estrutura() {
	const g = guardado();
	if (g.valor && g.valor.tabelas) return g.valor;
	const pri = `${bancoEmpresa.prefixo()}_principal`;
	const [l] = await b.consultar(`SELECT
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME IN ('cbs_alerta_resumo', 'cbs_formato_novo')) tabelas,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'credito_ibscbs_configuracao' AND COLUMN_NAME = 'CREDENCIAL_RECUSADA_EM') recusa,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME IN ('cbs_alerta_dias_credito_travado', 'cbs_alerta_dia_fechamento')) parametros`,
	{ pri });
	const [creditos, debitos, darf, pagamentos] = await Promise.all([
		require('../credito_ibscbs/estrutura').estrutura(), require('../debito_cbs/estrutura').estrutura(),
		require('../darf_cbs/estrutura').estrutura(), require('../pagamento_cbs/estrutura').estrutura(),
	]);
	g.valor = {
		tabelas: Number(l.tabelas) === 2 && Number(l.recusa) === 1, parametros: Number(l.parametros) === 2,
		creditos: !!creditos.tabelas, debitos: !!debitos.tabelas, darf: !!darf.tabelas, pagamentos: !!pagamentos.tabelas,
	};
	return g.valor;
}

/** Lança 409 quando o banco não tem as tabelas do painel. */
async function exigir() {
	const e = await estrutura();
	if (!e.tabelas || !e.creditos) throw new ErroPainel(409, SEM_SCRIPT, { semScript: true });
	return e;
}

/** O banco tem as tabelas? (para as rotinas e as outras telas: sem elas, seguem como antes) */
const existe = async () => (await estrutura()).tabelas;

module.exports = { PRI, PUB, FIN, estrutura, exigir, existe, ErroPainel, SEM_SCRIPT };
