const bancoEmpresa = require('../../../utils/banco_empresa');
const b = require('../dfe/banco');

/*
 * O que o banco da empresa atual tem: tabelas dos débitos (script_debitos_cbs), a credencial dos créditos
 * (script_creditos_ibscbs, a mesma para as duas APIs), os itens de IBS/CBS das notas, o CT-e emitido (cad_cte) e os
 * pagamentos de CBS (script_pagamentos_cbs).
 */

class ErroDebito extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const SEM_SCRIPT = 'O banco desta empresa ainda não recebeu a atualização dos débitos de CBS (script_debitos_cbs). Fale com o suporte da MaestriaTech.';
const TABELAS = ['debito_cbs_consulta', 'debito_cbs_documento', 'debito_cbs_oficial', 'debito_cbs_historico', 'credito_ibscbs_configuracao'];

const guardado = bancoEmpresa.porEmpresa(() => ({ valor: null }));

async function estrutura() {
	const g = guardado();
	if (g.valor && g.valor.tabelas) return g.valor;
	const p = bancoEmpresa.prefixo();
	const [l] = await b.consultar(`SELECT
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME IN (:tabelas)) tabelas,
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'mvto_produtos_ibscbs') nota,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'cad_cte' AND COLUMN_NAME = 'CHAVE_CTE') cte,
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'xml_cte') xmlCte,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'cad_nf' AND COLUMN_NAME = 'COD_VERIFICACAO_NFSE') nfse,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'xml_fatur' AND COLUMN_NAME = 'XML_NFSE') xmlNfse,
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME IN ('cbs_pagamento', 'cbs_pagamento_item')) pagamentos`,
	{ pri: `${p}_principal`, tabelas: TABELAS });
	g.valor = {
		tabelas: Number(l.tabelas) === TABELAS.length, nota: Number(l.nota) === 1, cte: Number(l.cte) === 1 && Number(l.xmlCte) === 1,
		nfse: Number(l.nfse) === 1 && Number(l.xmlNfse) === 1,
		// Pagamentos de CBS (script_pagamentos_cbs): recolhido pelo cliente na listagem e na prévia
		pagamentos: Number(l.pagamentos) === 2,
	};
	return g.valor;
}

/** Lança 409 quando o banco não tem as tabelas. */
async function exigir() {
	const e = await estrutura();
	if (!e.tabelas) throw new ErroDebito(409, SEM_SCRIPT, { semScript: true });
	return e;
}

module.exports = { PRI, PUB, estrutura, exigir, ErroDebito, SEM_SCRIPT };
