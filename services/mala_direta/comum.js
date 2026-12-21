/*
 * Peças comuns das malas diretas (clientes e produtos): erro de regra e a leitura dos filtros que chegam da tela.
 * Puras, testadas sem banco.
 */

class ErroMalaDireta extends Error {
	constructor(message, status = 422, detalhes) {
		super(message);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const texto = (v, max = 100) => String(v ?? '').trim().slice(0, max);
const inteiro = (v) => {
	const n = Number(String(v ?? '').trim());
	return Number.isInteger(n) && n > 0 ? n : 0;
};
const sn = (v) => ['S', 'SIM', '1', 'TRUE'].includes(String(v ?? '').trim().toUpperCase());

/** Lista de códigos ("1,2,3" ou array), sem repetir; `decodificar` desfaz o código da tela (hash). */
function listaCodigos(v, decodificar = (x) => x) {
	const bruto = Array.isArray(v) ? v : String(v ?? '').split(',');
	return [...new Set(bruto.map((x) => inteiro(decodificar(String(x).trim()))).filter(Boolean))];
}

/** Valor de um enum (chave do mapa); vazio = padrão; inválido acrescenta o problema e fica no padrão. */
function opcao(v, mapa, padrao, invalido, problemas) {
	const t = String(v ?? '').trim().toUpperCase();
	if (!t) return padrao;
	if (mapa[t]) return t;
	problemas.push(`${invalido}: use ${Object.keys(mapa).join(', ')}`);
	return padrao;
}

/** "dd/mm/aaaa" ou "aaaa-mm-dd" → "aaaa-mm-dd"; '' vazio; null inválido. */
function data(v) {
	const t = String(v ?? '').trim();
	if (!t) return '';
	let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
	const [a, me, d] = m ? [m[3], m[2], m[1]] : ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t)) ? [m[1], m[2], m[3]] : []);
	if (!a) return null;
	const dt = new Date(Date.UTC(Number(a), Number(me) - 1, Number(d)));
	if (dt.getUTCFullYear() !== Number(a) || dt.getUTCMonth() !== Number(me) - 1 || dt.getUTCDate() !== Number(d)) return null;
	return `${a}-${String(me).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Texto do cadastro sem os valores de preenchimento do desktop ("(  )    -", "00000-000", só símbolos). */
function limpo(v) {
	if (v === null || v === undefined) return '';
	const t = String(v).trim();
	return /[1-9a-zà-ú]/i.test(t) ? t : '';
}

/** Enum no formato das opções da tela: [{ valor, rotulo }]. */
const enumParaTela = (mapa) => Object.entries(mapa).map(([valor, rotulo]) => ({ valor, rotulo }));

module.exports = { ErroMalaDireta, texto, inteiro, sn, listaCodigos, opcao, data, limpo, enumParaTela };
