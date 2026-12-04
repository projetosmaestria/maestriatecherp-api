const forge = require('node-forge');

/*
 * Certificado digital A1 (.pfx/.p12) da empresa: leitura com node-forge (funciona também com os .pfx antigos em
 * RC2/3DES que o OpenSSL 3 do Node não abre), dados para a tela (titular, CNPJ, emissor, validade) e a chave e o
 * certificado em PEM para o TLS mútuo e a assinatura dos eventos. A senha e a chave nunca vão para log nem resposta.
 *
 * CNPJ do e-CNPJ ICP-Brasil: no CN ("RAZAO SOCIAL:12345678000199") ou no SubjectAltName otherName 2.16.76.1.3.3.
 */

class ErroCertificado extends Error {
	constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const OID_CNPJ = '2.16.76.1.3.3';
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

function nomeDe(atributos) {
	const cn = atributos.getField('CN');
	return cn ? String(cn.value) : '';
}

/** CNPJ do certificado ('' quando não achou). */
function cnpjDoCertificado(cert) {
	const cn = nomeDe(cert.subject);
	const doCn = cn.match(/:(\d{14})\s*$/);
	if (doCn) return doCn[1];
	const san = cert.getExtension('subjectAltName');
	if (san && Array.isArray(san.altNames)) {
		for (const nome of san.altNames) {
			// otherName (tipo 0): o valor vem em ASN.1; o CNPJ são 14 dígitos dentro dele
			if (nome.type === 0 && nome.value) {
				try {
					const bruto = typeof nome.value === 'string' ? nome.value : forge.asn1.toDer(nome.value).getBytes();
					if (bruto.includes(forge.asn1.oidToDer(OID_CNPJ).getBytes())) {
						const m = bruto.match(/(\d{14})/);
						if (m) return m[1];
					}
				} catch (e) { /* segue */ }
			}
		}
	}
	return '';
}

/**
 * Abre o .pfx. Devolve { chavePem, certPem, cadeiaPem, titular, cnpj, emissor, serie, validoDe, validade }.
 * Erro claro (ErroCertificado) para senha errada, arquivo que não é PKCS#12 ou sem chave privada.
 */
function abrir(pfx, senha) {
	if (!pfx || !pfx.length) throw new ErroCertificado('Envie o arquivo do certificado (.pfx ou .p12).');
	let p12;
	try {
		const asn1 = forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(pfx).toString('binary')));
		p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, String(senha ?? ''));
	} catch (e) {
		const msg = String(e && e.message);
		if (/password|MAC|Invalid/i.test(msg)) throw new ErroCertificado('A senha do certificado não confere.', { senha: true });
		throw new ErroCertificado('O arquivo não é um certificado A1 (.pfx ou .p12) válido.');
	}
	const chaves = [
		...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []),
		...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []),
	].filter((b) => b.key);
	const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []).filter((b) => b.cert).map((b) => b.cert);
	if (!chaves.length) throw new ErroCertificado('O arquivo não traz a chave privada: exporte o certificado A1 com a chave (.pfx).');
	if (!certs.length) throw new ErroCertificado('O arquivo não traz o certificado.');
	const chave = chaves[0].key;
	// O certificado da empresa é o que tem a mesma chave pública da chave privada (os demais são da cadeia)
	const modulo = chave.n ? chave.n.toString(16) : '';
	const cert = certs.find((c) => c.publicKey && c.publicKey.n && c.publicKey.n.toString(16) === modulo) || certs[0];
	const cadeia = certs.filter((c) => c !== cert);
	return {
		chavePem: forge.pki.privateKeyToPem(chave),
		certPem: forge.pki.certificateToPem(cert),
		cadeiaPem: cadeia.map((c) => forge.pki.certificateToPem(c)).join(''),
		titular: nomeDe(cert.subject).replace(/:\d{11,14}\s*$/, '').trim(),
		cnpj: cnpjDoCertificado(cert),
		emissor: nomeDe(cert.issuer),
		serie: String(cert.serialNumber || '').toUpperCase(),
		validoDe: cert.validity.notBefore,
		validade: cert.validity.notAfter,
	};
}

/** Corpo do certificado em base64 (sem cabeçalho PEM), para o X509Certificate da assinatura. */
function certBase64(certPem) {
	return String(certPem).replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');
}

/** Dias até vencer (negativo = vencido). */
function diasParaVencer(validade, agora = new Date()) {
	if (!validade) return null;
	return Math.floor((new Date(validade).getTime() - agora.getTime()) / 86400000);
}

/**
 * Confere se o certificado serve para a empresa: dentro da validade e com a mesma raiz de CNPJ (8 primeiros dígitos;
 * o e-CNPJ da matriz atende as filiais na Distribuição DF-e). Devolve a lista de problemas ([] = ok).
 */
function conferir(info, cnpjEmpresa, agora = new Date()) {
	const problemas = [];
	if (info.validade && new Date(info.validade) < agora) problemas.push('O certificado está vencido.');
	if (info.validoDe && new Date(info.validoDe) > agora) problemas.push('O certificado ainda não começou a valer.');
	const emp = soDigitos(cnpjEmpresa);
	if (!info.cnpj) problemas.push('Não foi possível ler o CNPJ do certificado: use um e-CNPJ A1 da empresa.');
	else if (emp && info.cnpj.slice(0, 8) !== emp.slice(0, 8)) problemas.push(`O certificado é de outro CNPJ (${info.cnpj}); a empresa é ${emp}.`);
	return problemas;
}

/**
 * Gera um certificado A1 FICTÍCIO autoassinado (testes e ambiente de demonstração). Nunca é um certificado real.
 * Devolve { pfx (Buffer), senha, certPem, chavePem }.
 */
function gerarFicticio({ razao = 'EMPRESA FICTICIA LTDA', cnpj = '11222333000181', senha = 'demo1234', diasValidade = 365, inicio = new Date(), bits = 2048 } = {}) {
	const chaves = forge.pki.rsa.generateKeyPair({ bits, e: 0x10001 });
	const cert = forge.pki.createCertificate();
	cert.publicKey = chaves.publicKey;
	cert.serialNumber = `0${forge.util.bytesToHex(forge.random.getBytesSync(8))}`;
	cert.validity.notBefore = new Date(inicio.getTime() - 86400000);
	cert.validity.notAfter = new Date(inicio.getTime() + diasValidade * 86400000);
	const subject = [{ name: 'commonName', value: `${razao}:${cnpj}` }, { name: 'countryName', value: 'BR' }, { name: 'organizationName', value: 'ICP-Brasil (FICTICIO)' }];
	cert.setSubject(subject);
	cert.setIssuer([{ name: 'commonName', value: 'AC FICTICIA MaestriaTech (SOMENTE TESTES)' }, { name: 'countryName', value: 'BR' }]);
	cert.setExtensions([{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true, keyEncipherment: true }, { name: 'extKeyUsage', clientAuth: true }]);
	cert.sign(chaves.privateKey, forge.md.sha256.create());
	const p12 = forge.pkcs12.toPkcs12Asn1(chaves.privateKey, [cert], senha, { algorithm: '3des' });
	return {
		pfx: Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary'), senha,
		certPem: forge.pki.certificateToPem(cert), chavePem: forge.pki.privateKeyToPem(chaves.privateKey),
	};
}

module.exports = { abrir, conferir, certBase64, diasParaVencer, gerarFicticio, cnpjDoCertificado, ErroCertificado };
