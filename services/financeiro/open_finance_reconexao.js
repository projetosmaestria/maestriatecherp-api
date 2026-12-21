/**
 * Refazer a conexão do Open Finance de uma conta movimento (chamado 52525). Quando o consentimento no banco falha
 * (statusOpenfinance FALHA, ex.: "User requested input had expired" no Sicoob da Chavenco, parado há 2 meses), é revogado
 * pela TecnoSpeed (REVOGADO, "Conector revogado após 7 dias sem resolução") ou fica INATIVO, a conta não volta sozinha:
 * a TecnoSpeed pede para revogar o conector e conectar de novo.
 *
 * refazer() revoga a conexão no mesmo cadastro (PUT /account/{hash}/openfinance/revoke com revokeAndDisable: false, que
 * mantém o extrato habilitado e devolve um link novo, válido por 72 h e de uso único). Assim não cria outro cadastro da
 * mesma conta na TecnoSpeed (os repetidos da Belka e da Chavenco vieram disso). Conta com a conexão ATIVA não é mexida.
 *
 * Chamada manual do acesso restrito (exceção à regra de só a rotina automática chamar a TecnoSpeed, como o vínculo):
 * um GET /account/{hash}, o PUT de revogação e, só sem link na resposta, mais um GET.
 */
const contasMovimento = require('../../models/financeiro/contas_movimento');
const Filial = require('../../models/parametro/empresa');
const bancoEmpresa = require('../../utils/banco_empresa');
const { limpar: limparDocumento } = require('../../utils/documentos');
const openFinance = require('./open_finance_service');

/** Situações em que a conexão precisa ser refeita (a mensagem da sincronização orienta a refazer). */
const SITUACOES_REFAZER = new Set(['FALHA', 'REVOGADO', 'INATIVO']);

class ErroReconexao extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

const umaConta = (dados) => {
	const acc = dados && dados.accounts !== undefined ? dados.accounts : dados;
	return Array.isArray(acc) ? acc[0] || null : acc || null;
};
const situacaoDe = (acc) => String((acc && (acc.statusOpenfinance || acc.statusOpenFinance)) || '').trim().toUpperCase();
const linkDe = (acc) => String((acc && (acc.openfinanceLink || acc.openFinanceLink)) || '').trim();
const motivoDe = (acc) => String((acc && (acc.openFinanceErrorMessage || acc.openfinanceErrorMessage)) || '').trim();

async function requisitar(metodo, url, headers, corpo) {
	const r = await fetch(url, { method: metodo, headers: { ...headers, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
	const texto = await r.text().catch(() => '');
	let json = null;
	try { json = JSON.parse(texto); } catch (e) { /* sem JSON */ }
	if (!r.ok) {
		const diag = openFinance.interpretarErroProvedor(r, texto, json);
		const erro = new ErroReconexao(502, `A TecnoSpeed recusou (HTTP ${r.status})${diag.motivo ? `: ${diag.motivo}` : '.'}`);
		erro.statusProvedor = r.status;
		throw erro;
	}
	return json;
}

/**
 * Revoga a conexão da conta movimento na TecnoSpeed e devolve o link novo do conector.
 * Resposta: { accountHash, openfinanceLink, situacaoAnterior, motivoAnterior }. Não grava nada na conta (quem chama grava).
 */
async function refazer(codigo) {
	if (String(bancoEmpresa.config('OPEN_FINANCE_SIMULADO') || '').toUpperCase() === 'S') {
		throw new ErroReconexao(409, 'O Open Finance está simulado nesta instalação: não há conexão para refazer.');
	}
	const conta = await contasMovimento.findOne({ where: { codigo } });
	if (!conta) throw new ErroReconexao(404, `Conta movimento ${codigo} não encontrada!`);
	const hash = String(conta.openfinance_hash || '').trim();
	if (!hash) throw new ErroReconexao(409, 'Esta conta ainda não foi cadastrada no Open Finance: use o botão Open Finance para habilitá-la.');

	const filial = await Filial.findOne({ where: { codigo: conta.filial } });
	const pagador = filial ? limparDocumento(filial.cnpj) : '';
	if (!pagador) throw new ErroReconexao(422, 'A empresa da conta movimento está sem CNPJ.');

	let headers;
	try {
		headers = openFinance.cabecalhos(pagador);
	} catch (e) {
		throw new ErroReconexao(e.status || 503, e.message);
	}
	const base = `${openFinance.urlBase()}/account/${encodeURIComponent(hash)}`;

	const antes = umaConta(await requisitar('GET', base, headers));
	const situacaoAnterior = situacaoDe(antes);
	const motivoAnterior = motivoDe(antes);
	if (situacaoAnterior === 'ATIVO') {
		throw new ErroReconexao(409, 'A conexão do Open Finance desta conta está ativa no banco: não há o que refazer.');
	}

	let link = '';
	let motivoSemLink = '';
	try {
		const r = await requisitar('PUT', `${base}/openfinance/revoke`, headers, { revokeAndDisable: false });
		link = linkDe(r);
		motivoSemLink = String((r && r.openfinanceLinkUnavailableReason) || '').trim();
	} catch (e) {
		// Já revogada (pela TecnoSpeed ou antes): a consulta da conta devolve o link vigente ou emite outro
		if (!SITUACOES_REFAZER.has(situacaoAnterior) && situacaoAnterior !== 'PENDENTE_ATIVACAO') throw e;
		console.error(`[Open Finance] revogação recusada (conta ${codigo}, situação ${situacaoAnterior}): ${e.message}`);
	}
	if (!link && !motivoSemLink) {
		const depois = umaConta(await requisitar('GET', base, headers));
		link = linkDe(depois);
		motivoSemLink = String((depois && depois.openfinanceLinkUnavailableReason) || '').trim();
	}
	if (!link) {
		throw new ErroReconexao(409, motivoSemLink
			? `A TecnoSpeed não liberou um link novo: ${motivoSemLink}`
			: 'A TecnoSpeed não devolveu o link novo do conector. Tente de novo mais tarde ou fale com o suporte da TecnoSpeed.');
	}
	return { accountHash: hash, openfinanceLink: link, situacaoAnterior, motivoAnterior };
}

module.exports = { refazer, ErroReconexao, SITUACOES_REFAZER };
