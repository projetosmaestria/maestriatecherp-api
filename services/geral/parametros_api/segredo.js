const crypto = require('crypto');
const b = require('./banco');
const { temColuna } = require('../../ppcp/roteiro');

/*
 * Token de integração guardado de forma que um supervisor consiga vê-lo de novo (parametro_api_sax.TOKEN_CIFRADO,
 * script_token_api_cifrado.sql). AES-256-GCM com a chave derivada do SECRET da API: quem só tem o banco não lê o token.
 * A conferência do token nas chamadas continua só pelo TOKEN_HASH; esta coluna serve apenas para mostrar.
 *
 * Base sem a coluna, token anterior a ela ou SECRET trocado: o token não pode ser mostrado (gere um novo).
 */

const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/** Base com o script aplicado? (guardado por 5 minutos em temColuna; chame fora da transação) */
const disponivel = () => temColuna(`${b.PRI()}.parametro_api_sax`, 'TOKEN_CIFRADO');

function chave() {
	const base = String(process.env.SECRET || '');
	return base ? crypto.createHash('sha256').update(`saxweb-token-integracao|${base}`, 'utf8').digest() : null;
}

function cifrar(token) {
	const k = chave();
	if (!k || !token) return null;
	const iv = crypto.randomBytes(12);
	const cifra = crypto.createCipheriv('aes-256-gcm', k, iv);
	const texto = Buffer.concat([cifra.update(String(token), 'utf8'), cifra.final()]);
	return Buffer.concat([iv, texto, cifra.getAuthTag()]).toString('base64');
}

/** O token, ou null. Confere com o TOKEN_HASH da linha: texto de outra linha ou de um token já trocado não serve. */
function decifrar(cifrado, hashDaLinha) {
	const k = chave();
	if (!k || !cifrado) return null;
	try {
		const dados = Buffer.from(String(cifrado), 'base64');
		const cifra = crypto.createDecipheriv('aes-256-gcm', k, dados.subarray(0, 12), { authTagLength: 16 });
		cifra.setAuthTag(dados.subarray(dados.length - 16));
		const token = Buffer.concat([cifra.update(dados.subarray(12, dados.length - 16)), cifra.final()]).toString('utf8');
		return hash(token) === hashDaLinha ? token : null;
	} catch (e) {
		return null;
	}
}

module.exports = { disponivel, cifrar, decifrar };
