const bancoEmpresa = require('../../../utils/banco_empresa');
const b = require('../dfe/banco');

/*
 * O que o banco da empresa atual tem para os pagamentos de CBS: as tabelas dos pagamentos (script_pagamentos_cbs), as do
 * DARF (script_darf_cbs), as dos débitos (script_debitos_cbs) e as dos créditos com a credencial (script_creditos_ibscbs).
 */

class ErroPagamento extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const FIN = bancoEmpresa.banco('financeiro');
const SEM_SCRIPT = 'O banco desta empresa ainda não recebeu a atualização dos pagamentos de CBS (script_pagamentos_cbs). Fale com o suporte da MaestriaTech.';
const TABELAS = [
	'cbs_pagamento_consulta', 'cbs_pagamento', 'cbs_pagamento_item', 'cbs_pagamento_historico', 'cbs_darf', 'cbs_darf_documento',
	'debito_cbs_documento', 'credito_ibscbs_documento', 'credito_ibscbs_configuracao',
];

const guardado = bancoEmpresa.porEmpresa(() => ({ valor: null }));

async function estrutura() {
	const g = guardado();
	if (g.valor && g.valor.tabelas) return g.valor;
	const pri = `${bancoEmpresa.prefixo()}_principal`;
	const [l] = await b.consultar(`SELECT
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME IN (:tabelas)) tabelas,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'cbs_darf' AND COLUMN_NAME = 'NUMERO_DARF') numero`,
	{ pri, tabelas: TABELAS });
	g.valor = { tabelas: Number(l.tabelas) === TABELAS.length && Number(l.numero) === 1 };
	return g.valor;
}

/** Lança 409 quando o banco não tem as tabelas. */
async function exigir() {
	const e = await estrutura();
	if (!e.tabelas) throw new ErroPagamento(409, SEM_SCRIPT, { semScript: true });
	return e;
}

/** O banco tem as tabelas? (para as outras telas e rotinas: sem elas, seguem como antes) */
const existe = async () => (await estrutura()).tabelas;

module.exports = { PRI, PUB, FIN, estrutura, exigir, existe, ErroPagamento, SEM_SCRIPT };
