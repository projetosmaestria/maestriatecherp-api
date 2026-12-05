const crypto = require('crypto');
const { ErroCobranca, texto, digitos } = require('./comum');

/*
 * Certificado em dois arquivos (.crt + .key), como o Itaú (certificado dinâmico emitido pelo próprio banco) e o Inter
 * (certificado baixado na criação da aplicação no Internet Banking) entregam: leitura, conferência de que a chave é a do
 * certificado e os dados para a tela (titular, CNPJ, validade). Aceita o texto PEM, o PEM em base64 (arquivo lido pela
 * tela) e o certificado em DER. A chave nunca vai para log nem resposta.
 */

const ehPem = (s) => /-----BEGIN [A-Z0-9 ]+-----/.test(s);

/** Texto PEM a partir do que a tela ou o desktop mandou (PEM, base64 do PEM ou base64 do DER). */
function normalizar(valor, tipo) {
	const bruto = String(valor || '').trim();
	if (!bruto) return '';
	if (ehPem(bruto)) return bruto.replace(/\r\n/g, '\n');
	const buf = Buffer.from(bruto.replace(/\s+/g, ''), 'base64');
	const comoTexto = buf.toString('utf8');
	if (ehPem(comoTexto)) return comoTexto.trim().replace(/\r\n/g, '\n');
	if (!buf.length) return '';
	try {
		if (tipo === 'certificado') return new crypto.X509Certificate(buf).toString();
		return crypto.createPrivateKey({ key: buf, format: 'der', type: 'pkcs8' }).export({ type: 'pkcs8', format: 'pem' }).toString();
	} catch (e) {
		return '';
	}
}

/** CNPJ do certificado ('' quando não achou): no CN ("NOME:12345678000199") ou em qualquer sequência de 14 dígitos. */
function cnpjDe(subject) {
	const m = String(subject || '').match(/(\d{14})/);
	return m ? m[1] : '';
}

/**
 * Abre o par .crt + .key. Devolve { certPem, chavePem, titular, cnpj, validade, inicio }. Lança 422 com o motivo
 * (arquivo que não é certificado, chave de outro certificado, vencido).
 */
function abrir(crt, key, agora = new Date()) {
	const certPem = normalizar(crt, 'certificado');
	const chavePem = normalizar(key, 'chave');
	if (!certPem) throw new ErroCobranca(422, 'O arquivo do certificado (.crt) não foi reconhecido: envie o .crt (ou .pem) que o banco entregou.');
	if (!chavePem) throw new ErroCobranca(422, 'O arquivo da chave (.key) não foi reconhecido: envie o .key que acompanha o certificado.');
	let x509;
	try { x509 = new crypto.X509Certificate(certPem); } catch (e) { throw new ErroCobranca(422, 'O arquivo do certificado (.crt) não foi reconhecido: envie o .crt (ou .pem) que o banco entregou.'); }
	let chave;
	try { chave = crypto.createPrivateKey(chavePem); } catch (e) { throw new ErroCobranca(422, 'A chave (.key) não foi aberta: envie a chave sem senha, em PEM, como o banco entregou.'); }
	if (!x509.checkPrivateKey(chave)) throw new ErroCobranca(422, 'A chave (.key) não é a deste certificado (.crt): envie os dois arquivos da mesma aplicação.');
	const validade = new Date(x509.validTo);
	const inicio = new Date(x509.validFrom);
	if (validade < agora) throw new ErroCobranca(422, `O certificado venceu em ${validade.toLocaleDateString('pt-BR')}: gere um novo no portal do banco.`);
	if (inicio > agora) throw new ErroCobranca(422, `O certificado só começa a valer em ${inicio.toLocaleDateString('pt-BR')}.`);
	const cn = (String(x509.subject).match(/CN=([^\n]+)/) || [])[1] || '';
	return {
		certPem: certPem.endsWith('\n') ? certPem : `${certPem}\n`,
		chavePem: chave.export({ type: 'pkcs8', format: 'pem' }).toString(),
		titular: texto(cn.split(':')[0]) || texto(cn),
		cnpj: digitos(cnpjDe(x509.subject)),
		validade, inicio,
	};
}

module.exports = { abrir, normalizar, ehPem };
