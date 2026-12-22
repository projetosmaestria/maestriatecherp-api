const bancoEmpresa = require('../../../utils/banco_empresa');
const b = require('../dfe/banco');

/*
 * O que o banco da empresa atual tem para o teste da credencial e a validação da integração da CBS
 * (script_credencial_cbs.sql). Sem o script, as rotas novas respondem 409 (sem_script) e a configuração da credencial
 * segue como antes (sem teste ao gravar, sem confirmação da produção). Sem o script_credencial_cbs_2 (coluna MODO), só a
 * validação em Produção (somente leitura) responde 409 (sem_script); o resto segue como hoje.
 */

class ErroCredencial extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const SEM_SCRIPT = 'O banco desta empresa ainda não recebeu a atualização da credencial da CBS (script_credencial_cbs). Fale com o suporte da MaestriaTech.';
const SEM_SCRIPT_MODO = 'O banco desta empresa ainda não recebeu a atualização da validação em Produção (script_credencial_cbs_2). Fale com o suporte da MaestriaTech.';

const guardado = bancoEmpresa.porEmpresa(() => ({ valor: null }));

async function estrutura() {
	const g = guardado();
	// Guardado só com tudo aplicado (o script_credencial_cbs_2 pode chegar com a API no ar)
	if (g.valor && g.valor.tabelas && g.valor.modo) return g.valor;
	const pri = `${bancoEmpresa.prefixo()}_principal`;
	const [l] = await b.consultar(`SELECT
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME IN ('cbs_validacao', 'cbs_validacao_passo')) tabelas,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'credito_ibscbs_configuracao'
			AND COLUMN_NAME IN ('CREDENCIAL_TESTE', 'CREDENCIAL_VALIDADE', 'PRODUCAO_CONFIRMADA_EM')) colunas,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'cbs_validacao' AND COLUMN_NAME = 'MODO') modo`, { pri });
	const tabelas = Number(l.tabelas) === 2 && Number(l.colunas) === 3;
	// modo: script_credencial_cbs_2 (validação em Produção, somente leitura)
	g.valor = { tabelas, modo: tabelas && Number(l.modo) === 1 };
	return g.valor;
}

/** O banco tem o script? (para as rotinas e a configuração: sem ele, seguem como antes) */
const existe = async () => (await estrutura()).tabelas;

/** Lança 409 (sem_script) quando o banco não tem o script. */
async function exigir() {
	if (!(await existe())) throw new ErroCredencial(409, SEM_SCRIPT, { semScript: true });
	return true;
}

/** O banco tem a coluna MODO da validação (script_credencial_cbs_2)? */
const temModo = async () => (await estrutura()).modo;

module.exports = { PRI, PUB, estrutura, existe, exigir, temModo, ErroCredencial, SEM_SCRIPT, SEM_SCRIPT_MODO };
