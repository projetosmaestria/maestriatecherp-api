const bancoEmpresa = require('../../../utils/banco_empresa');
const b = require('../dfe/banco');

/* O que o banco da empresa atual tem: tabelas desta tela, XML dos documentos recebidos, uso pessoal do produto e o crédito
 * presumido (script_creditos_ibscbs_presumido; sem ele, o crédito presumido fica fora e a tela funciona como antes). */

class ErroCredito extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const SEM_SCRIPT = 'O banco desta empresa ainda não recebeu a atualização dos créditos de CBS/IBS (script_creditos_ibscbs). Fale com o suporte da MaestriaTech.';

const guardado = bancoEmpresa.porEmpresa(() => ({ valor: null }));

async function estrutura() {
	const g = guardado();
	if (g.valor && g.valor.tabelas) return g.valor;
	const p = bancoEmpresa.prefixo();
	const [l] = await b.consultar(`SELECT
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME IN ('credito_ibscbs_configuracao', 'credito_ibscbs_consulta', 'credito_ibscbs_documento', 'credito_ibscbs_documento_item', 'credito_ibscbs_oficial')) tabelas,
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'dfe_documento_xml') dfe,
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'mvto_produtos_ibscbs') nota,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'credito_ibscbs_exigir_extincao') parametro,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pub AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'USO_CONSUMO_PESSOAL') pessoal,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'credito_ibscbs_documento' AND COLUMN_NAME = 'PRESUMIDO_CBS') presumido`, { pri: `${p}_principal`, pub: `${p}_publico` });
	g.valor = { tabelas: Number(l.tabelas) === 5, dfe: Number(l.dfe) === 1, nota: Number(l.nota) === 1, parametro: Number(l.parametro) === 1, pessoal: Number(l.pessoal) === 1, presumido: Number(l.presumido) === 1 };
	return g.valor;
}

/** Lança 409 quando o banco não tem as tabelas. */
async function exigir() {
	const e = await estrutura();
	if (!e.tabelas) throw new ErroCredito(409, SEM_SCRIPT, { semScript: true });
	return e;
}

module.exports = { PRI, PUB, estrutura, exigir, ErroCredito, SEM_SCRIPT };
