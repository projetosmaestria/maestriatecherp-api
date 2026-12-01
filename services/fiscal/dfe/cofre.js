const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * Cifra do certificado A1 e da senha (AES-256-GCM do utilitário de criptografia das integrações). Chave própria, fora
 * do banco: DFE_CHAVE_CRIPTOGRAFIA (32 bytes em base64 ou 64 hexadecimais; DFE_CHAVE_ANTERIOR para a troca de chave).
 * Contexto por empresa (DFE_CERTIFICADO:<filial> / DFE_SENHA:<filial>) como dado autenticado: o valor copiado para
 * outra empresa não abre.
 */

class ErroCofre extends Error {}

const ambiente = (env = process.env) => ({ MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.DFE_CHAVE_CRIPTOGRAFIA, MARKETPLACE_CHAVE_ANTERIOR: env.DFE_CHAVE_ANTERIOR });
const SEM_CHAVE = 'A chave de criptografia do certificado digital não está configurada no servidor da API (DFE_CHAVE_CRIPTOGRAFIA). Fale com o suporte da Xkey.';

function disponivel(env = process.env) {
	try { cripto.chaves(ambiente(env)); return true; } catch (e) { return false; }
}

/** { pfx: texto cifrado, senha: texto cifrado } */
function cifrar(filial, pfx, senha, env = process.env) {
	if (!disponivel(env)) throw new ErroCofre(SEM_CHAVE);
	return {
		pfx: cripto.cifrar(Buffer.from(pfx).toString('base64'), `DFE_CERTIFICADO:${Number(filial)}`, ambiente(env)),
		senha: cripto.cifrar(String(senha ?? ''), `DFE_SENHA:${Number(filial)}`, ambiente(env)) || '',
	};
}

/** { pfx: Buffer, senha } ou erro claro. */
function decifrar(filial, pfxCifrado, senhaCifrada, env = process.env) {
	if (!pfxCifrado) throw new ErroCofre('A empresa ainda não tem o certificado digital enviado.');
	if (!disponivel(env)) throw new ErroCofre(SEM_CHAVE);
	try {
		const pfx = Buffer.from(cripto.decifrar(pfxCifrado, `DFE_CERTIFICADO:${Number(filial)}`, ambiente(env)), 'base64');
		const senha = senhaCifrada ? cripto.decifrar(senhaCifrada, `DFE_SENHA:${Number(filial)}`, ambiente(env)) : '';
		return { pfx, senha };
	} catch (e) {
		throw new ErroCofre('Não foi possível abrir o certificado gravado (chave de criptografia diferente). Envie o certificado de novo.');
	}
}

module.exports = { cifrar, decifrar, disponivel, ErroCofre };
