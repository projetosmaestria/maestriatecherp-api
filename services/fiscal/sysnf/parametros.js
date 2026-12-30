const b = require('./banco');
const { limpar: limparDocumento } = require('../../../utils/documentos'); // CPF/CNPJ com letras (CNPJ alfanumérico)
const bancoEmpresa = require('../../../utils/banco_empresa');
const { DOCUMENTOS, TIPOS } = require('./constantes');

/*
 * Configuração do SysNF por empresa: colunas SYSNF_* da principal.empresas (script_sysnf.sql):
 *   SYSNF_URL (vazio = não emite pelo SysNF), SYSNF_TOKEN_EMITENTE (X-Emitente-Token, um só para NFS-e, NFC-e, NF-e, CT-e, MDF-e e DC-e) e
 *   SYSNF_TIPOS ("nfse,nfce,nfe,cte,mdfe,dce": documentos que a empresa pode emitir; vazio = nenhum).
 * O token da APLICAÇÃO (X-API-Key) não fica no banco: é configuração do servidor, lida do .env por bancoEmpresa.config
 *   (SYSNF_TOKEN; EMPRESA_<PREFIXO>_SYSNF_TOKEN para uma empresa que use outra aplicação do SysNF).
 * param_nfse/param_nfce/param_nfe guardam só os dados do próprio documento. Os tokens só saem daqui para o cliente HTTP
 * (ler); a tela e a auditoria recebem só "cadastrado ou não" (publico).
 */

class ErroParametros extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const PRI = () => bancoEmpresa.banco('principal');
const texto = (v) => String(v ?? '').trim();

function documento(tipo) {
	const d = DOCUMENTOS[String(tipo || '').toLowerCase()];
	if (!d) throw new ErroParametros(422, 'Documento inválido: use nfse, nfce, nfe, cte, mdfe ou dce.');
	return d;
}

/** https obrigatório, exceto o próprio computador (desenvolvimento). Sem barra no fim. */
function normalizarUrl(valor) {
	const url = texto(valor).replace(/\/+$/, '');
	if (!url) return '';
	let alvo;
	try { alvo = new URL(url); } catch (e) { throw new ErroParametros(422, 'O endereço do SysNF é inválido.'); }
	const local = /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(alvo.hostname);
	if (alvo.protocol !== 'https:' && !(local && alvo.protocol === 'http:')) throw new ErroParametros(422, 'O endereço do SysNF precisa começar com https://.');
	return alvo.origin;
}

/** "nfse, NFCE" ou ['nfse','nfce'] → ['nfse','nfce'] (só os conhecidos, sem repetir, na ordem do cadastro). */
function normalizarTipos(valor) {
	const lista = (Array.isArray(valor) ? valor : String(valor ?? '').split(/[,;\s]+/)).map((t) => texto(t).toLowerCase()).filter(Boolean);
	const invalidos = lista.filter((t) => !TIPOS.includes(t));
	if (invalidos.length) throw new ErroParametros(422, `Documento inválido em tipos: ${invalidos.join(', ')}. Use nfse, nfce, nfe, cte, mdfe ou dce.`);
	return TIPOS.filter((t) => lista.includes(t));
}

/** Lê a configuração da empresa (com os tokens: uso interno). */
async function ler(filial, transaction = null) {
	const f = Number(filial);
	const [l] = await b.consultar(`SELECT FILIAL, CNPJ, SYSNF_URL, SYSNF_TOKEN_EMITENTE, SYSNF_TIPOS FROM ${PRI()}.empresas WHERE FILIAL = :f LIMIT 1`,
		{ f }, transaction);
	if (!l) throw new ErroParametros(404, 'Empresa não encontrada.');
	const tipos = texto(l.SYSNF_TIPOS) ? normalizarTipos(l.SYSNF_TIPOS) : [];
	return {
		filial: f, cnpj: limparDocumento(l.CNPJ),
		url: texto(l.SYSNF_URL), token: texto(bancoEmpresa.config('SYSNF_TOKEN')), tokenEmitente: texto(l.SYSNF_TOKEN_EMITENTE), tipos,
		get ativo() { return !!this.url; },
		/** A empresa pode emitir este documento pelo SysNF? */
		emite(tipo) { return !!this.url && this.tipos.includes(documento(tipo).chave); },
	};
}

/** Versão sem segredos, para a tela e a auditoria. */
const publico = (p) => ({
	filial: p.filial, cnpj: p.cnpj, url: p.url, usa_sysnf: !!p.url, token_aplicacao: !!p.token, token_emitente: !!p.tokenEmitente, tipos: p.tipos,
	documentos: TIPOS.map((t) => ({ tipo: t, nome: DOCUMENTOS[t].nome, habilitado: p.emite(t) })),
});

/**
 * Grava a configuração da empresa. Campo não enviado não muda; texto vazio apaga. `tipos` aceita lista ou texto separado
 * por vírgula (os não citados ficam desabilitados). Devolve a configuração pública.
 */
async function gravar(filial, { url, tokenEmitente, tipos } = {}, transaction = null) {
	const f = Number(filial);
	await ler(f, transaction); // 404 se a empresa não existe
	const valores = {};
	if (url !== undefined) valores.SYSNF_URL = normalizarUrl(url) || null;
	if (tokenEmitente !== undefined) valores.SYSNF_TOKEN_EMITENTE = texto(tokenEmitente) || null;
	if (tipos !== undefined) valores.SYSNF_TIPOS = normalizarTipos(tipos).join(',') || null;
	const colunas = Object.keys(valores);
	if (colunas.length) {
		await b.executar(`UPDATE ${PRI()}.empresas SET ${colunas.map((c) => `${c} = :${c}`).join(', ')} WHERE FILIAL = :f`, { ...valores, f }, transaction);
	}
	return publico(await ler(f, transaction));
}

module.exports = { ErroParametros, documento, normalizarUrl, normalizarTipos, ler, gravar, publico };
