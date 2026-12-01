const cripto = require('../../marketplace/mercado_livre/cripto');
const { ErroCobranca } = require('./comum');

/*
 * Cifra das credenciais do convênio (client_id, certificado A1 e senha) com o AES-256-GCM das integrações. Chave fora
 * do banco: COBRANCA_CHAVE_CRIPTOGRAFIA (32 bytes em base64 ou 64 hexadecimais; COBRANCA_CHAVE_ANTERIOR para a troca).
 * Sem ela, vale a do certificado do Manifesto do destinatário (DFE_CHAVE_CRIPTOGRAFIA), que já guarda o mesmo e-CNPJ.
 * O contexto (COBRANCA:<campo>:<tipo de recebimento>) entra como dado autenticado: o valor copiado para outro convênio
 * não abre.
 */

const ambiente = (env = process.env) => ({
	MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.COBRANCA_CHAVE_CRIPTOGRAFIA || env.DFE_CHAVE_CRIPTOGRAFIA,
	MARKETPLACE_CHAVE_ANTERIOR: env.COBRANCA_CHAVE_ANTERIOR || env.DFE_CHAVE_ANTERIOR,
});
const SEM_CHAVE = 'A chave de criptografia da cobrança registrada não está configurada no servidor da API (COBRANCA_CHAVE_CRIPTOGRAFIA). Fale com o suporte da Xkey.';

function disponivel(env = process.env) {
	try { cripto.chaves(ambiente(env)); return true; } catch (e) { return false; }
}

const contexto = (campo, tipo) => `COBRANCA:${campo}:${Number(tipo) || 0}`;

function cifrar(campo, tipo, valor, env = process.env) {
	if (valor === null || valor === undefined || valor === '') return null;
	if (!disponivel(env)) throw new ErroCobranca(503, SEM_CHAVE);
	return cripto.cifrar(String(valor), contexto(campo, tipo), ambiente(env));
}

function decifrar(campo, tipo, valor, env = process.env) {
	if (!valor) return null;
	if (!disponivel(env)) throw new ErroCobranca(503, SEM_CHAVE);
	try {
		return cripto.decifrar(valor, contexto(campo, tipo), ambiente(env));
	} catch (e) {
		throw new ErroCobranca(422, 'Não foi possível abrir as credenciais gravadas do convênio (chave de criptografia diferente). Envie o certificado e o client_id de novo.');
	}
}

module.exports = { cifrar, decifrar, disponivel, SEM_CHAVE };
