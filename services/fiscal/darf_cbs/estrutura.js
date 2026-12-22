const bancoEmpresa = require('../../../utils/banco_empresa');
const b = require('../dfe/banco');

/*
 * O que o banco da empresa atual tem para o DARF da CBS: as tabelas do DARF (script_darf_cbs), as dos débitos
 * (script_debitos_cbs) e as dos créditos com a credencial (script_creditos_ibscbs).
 */

class ErroDarf extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const FIN = bancoEmpresa.banco('financeiro');
const SEM_SCRIPT = 'O banco desta empresa ainda não recebeu a atualização do DARF da CBS (script_darf_cbs). Fale com o suporte da MaestriaTech.';
const TABELAS = ['cbs_darf', 'cbs_darf_documento', 'debito_cbs_documento', 'debito_cbs_oficial', 'credito_ibscbs_documento', 'credito_ibscbs_oficial', 'credito_ibscbs_configuracao'];
const PARAMETROS = ['darf_cbs_fornecedor', 'darf_cbs_plano_financeiro', 'darf_cbs_centro_custo', 'darf_cbs_forma_pagamento'];

const guardado = bancoEmpresa.porEmpresa(() => ({ valor: null }));

async function estrutura() {
	const g = guardado();
	if (g.valor && g.valor.tabelas) return g.valor;
	const pri = `${bancoEmpresa.prefixo()}_principal`;
	const [l] = await b.consultar(`SELECT
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME IN (:tabelas)) tabelas,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME IN (:parametros)) parametros,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'cbs_darf' AND COLUMN_NAME = 'NUMERO_DARF') numero,
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'cbs_pagamento') pagamentos`,
	{ pri, tabelas: TABELAS, parametros: PARAMETROS });
	// numeroDarf e pagamentos: script_pagamentos_cbs (número do DARF e a ligação com o pagamento informado pela Receita)
	g.valor = {
		tabelas: Number(l.tabelas) === TABELAS.length, parametros: Number(l.parametros) === PARAMETROS.length,
		numeroDarf: Number(l.numero) === 1, pagamentos: Number(l.pagamentos) === 1,
	};
	return g.valor;
}

/** Lança 409 quando o banco não tem as tabelas. */
async function exigir() {
	const e = await estrutura();
	if (!e.tabelas) throw new ErroDarf(409, SEM_SCRIPT, { semScript: true });
	return e;
}

module.exports = { PRI, PUB, FIN, estrutura, exigir, ErroDarf, SEM_SCRIPT };
