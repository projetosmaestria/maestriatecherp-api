/*
 * Vínculo da conta movimento com o Open Finance (TecnoSpeed): antes de cadastrar a conta de novo (POST /account), procura
 * um cadastro que já existe para a mesma conta bancária no pagador. A TecnoSpeed aceita uma só conexão ativa por conta
 * bancária: cada clique em "Open Finance" criava outro cadastro, que voltava sem link ("esta conta bancária já tem uma
 * conexão Open Finance ativa em outro cadastro deste pagador") e o hash dele substituía o da conta (maringatec, 14/12/2026).
 *
 * procurar() devolve:
 *   { ativo: { accountHash, openfinanceId } }    cadastro com a conexão ativa: o vínculo é concluído com ele;
 *   { pendente: { accountHash, openfinanceLink } } o cadastro da própria conta ainda espera o consentimento: reenvia o link;
 *   null                                          nada aproveitável: segue o cadastro novo.
 * Só consultas (GET); falha de rede ou recusa do provedor viram null (o fluxo segue como antes). desligado: true = o
 * cadastro está com o extrato desligado (ex.: pendente que a Xkey desligou para liberar a vaga): religar() antes de usar.
 */

const MAX_CONSULTAS = 5;

const digitos = (v) => String(v === undefined || v === null ? '' : v).replace(/\D/g, '');
const semZeros = (v) => digitos(v).replace(/^0+/, '');

/**
 * Conexão concluída. Com a situação informada, vale ela (ATIVO; revogada fica INATIVO e pode manter o id); sem ela (o
 * GET /account/{hash} nem sempre traz), vale o openfinanceId, que a TecnoSpeed só preenche depois do consentimento.
 */
function ativo(acc) {
	if (!acc) return false;
	const situacao = String(acc.statusOpenfinance || acc.statusOpenFinance || '').trim().toUpperCase();
	if (situacao) return situacao === 'ATIVO';
	return Boolean(acc.openfinanceId || acc.openFinanceId);
}

const idDe = (acc) => acc.openfinanceId || acc.openFinanceId || '';
const desligado = (acc) => (acc.statementActived === false ? { desligado: true } : {});
const linkDe = (acc) => acc.openfinanceLink || acc.openFinanceLink || '';

/**
 * Mesmo banco, mesma conta e mesma agência. A agência compara pelo começo: a TecnoSpeed pode devolver a agência com o
 * dígito colado ("4541-0" do cadastro voltou como agency "45410").
 */
function mesmaConta(acc, dados) {
	if (!acc || semZeros(acc.bankCode) !== semZeros(dados.bankCode)) return false;
	if (semZeros(acc.accountNumber) !== semZeros(dados.accountNumber)) return false;
	const ag = semZeros(dados.agency);
	const agAcc = semZeros(acc.agency);
	return Boolean(ag) && (agAcc === ag || agAcc.startsWith(ag));
}

// Um registro de conta, venha como objeto, { accounts: {...} } ou { accounts: [...] }
function umaConta(dados) {
	const acc = dados && dados.accounts !== undefined ? dados.accounts : dados;
	return Array.isArray(acc) ? acc[0] || null : acc || null;
}

function listaContas(dados) {
	if (Array.isArray(dados)) return dados;
	if (dados && Array.isArray(dados.accounts)) return dados.accounts;
	if (dados && Array.isArray(dados.data)) return dados.data;
	return [];
}

async function obter(url, headers) {
	try {
		const r = await fetch(url, { method: 'GET', headers });
		if (!r.ok) {
			const texto = await r.text().catch(() => '');
			console.error(`[Open Finance] HTTP ${r.status} em GET ${url.replace(/(\/account\/)([^/?]{6})[^/?]*/, '$1$2...')}:`, texto.slice(0, 500));
			return null;
		}
		return await r.json();
	} catch (erro) {
		console.error(`[Open Finance] Falha em GET ${url}:`, erro.message || erro);
		return null;
	}
}

const consultarConta = async (urlBase, headers, hash) => umaConta(await obter(`${urlBase}/account/${encodeURIComponent(hash)}`, headers));

/**
 * @param {{ urlBase: string, headers: object, hashAtual?: string, dados: { bankCode, agency, accountNumber } }} p
 *   headers já com o payercpfcnpj do pagador.
 */
async function procurar({ urlBase, headers, hashAtual, dados }) {
	const vistos = new Set();
	let consultas = 0;

	// 1. O cadastro que a conta já tem
	if (hashAtual) {
		vistos.add(hashAtual);
		consultas++;
		const acc = await consultarConta(urlBase, headers, hashAtual);
		if (acc && ativo(acc)) return { ativo: { accountHash: acc.accountHash || hashAtual, openfinanceId: idDe(acc) }, ...desligado(acc) };
		if (acc && linkDe(acc)) return { pendente: { accountHash: acc.accountHash || hashAtual, openfinanceLink: linkDe(acc) }, ...desligado(acc) };
	}

	// 2. Outro cadastro da mesma conta bancária no pagador (feito antes, por outro vínculo ou outro sistema)
	const candidatos = listaContas(await obter(`${urlBase}/account`, headers))
		.filter((acc) => acc && acc.accountHash && !vistos.has(acc.accountHash) && mesmaConta(acc, dados));
	for (const cand of candidatos) {
		if (ativo(cand)) return { ativo: { accountHash: cand.accountHash, openfinanceId: idDe(cand) }, ...desligado(cand) };
		// A lista nem sempre traz a situação da conexão: confere o cadastro
		if (consultas >= MAX_CONSULTAS) break;
		consultas++;
		const acc = await consultarConta(urlBase, headers, cand.accountHash);
		if (acc && ativo(acc)) return { ativo: { accountHash: acc.accountHash || cand.accountHash, openfinanceId: idDe(acc) }, ...desligado(acc) };
	}
	return null;
}

/** Liga de novo o extrato do cadastro (PUT /account/{hash}). Devolve false se a TecnoSpeed recusar ou não responder. */
async function religar({ urlBase, headers, accountHash }) {
	try {
		const r = await fetch(`${urlBase}/account/${encodeURIComponent(accountHash)}`, { method: 'PUT', headers, body: JSON.stringify({ statementActived: true }) });
		if (!r.ok) console.error(`[Open Finance] HTTP ${r.status} ao religar o extrato (hash ${String(accountHash).slice(0, 6)}...):`, (await r.text().catch(() => '')).slice(0, 500));
		return r.ok;
	} catch (erro) {
		console.error('[Open Finance] Falha ao religar o extrato:', erro.message || erro);
		return false;
	}
}

module.exports = { procurar, religar, ativo, mesmaConta };
