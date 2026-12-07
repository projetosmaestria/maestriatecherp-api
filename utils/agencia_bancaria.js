/*
 * Agência e conta bancária como o SAX grava (Contas movimento, Fornecedores): um campo de texto só, com o sufixo depois
 * de '-', '/' ou '.' — a mesma leitura do desktop (getNumeroSemDigito/getDigitoDoNumero em _Shared/u_dm_boleto.pas:
 * procura primeiro '-', depois '/', depois '.').
 *
 * No Sicredi (748) o sufixo da agência é o POSTO da cooperativa, não um dígito: "0723.34" = cooperativa 0723, posto 34.
 * O posto fica no cadastro porque o boleto e a homologação bancária do Sicredi o exigem; Open Finance e CNAB de
 * pagamento usam só a cooperativa. Nos outros bancos o sufixo é o dígito verificador da agência (1 posição).
 */

const SICREDI = '748';

const apenasDigitos = (v) => String(v === undefined || v === null ? '' : v).replace(/\D/g, '');

/** Código do banco com 3 dígitos ("748-X" → "748", "1" → "001"); '' sem código. */
function codigoBanco(banco) {
	const numero = apenasDigitos(String(banco === undefined || banco === null ? '' : banco).split('-')[0]);
	return numero ? numero.slice(-3).padStart(3, '0') : '';
}

/** Separa o texto no primeiro '-' (ou '/', ou '.', nessa ordem, como o desktop). */
function separar(texto) {
	const bruto = String(texto === undefined || texto === null ? '' : texto).trim();
	for (const sep of ['-', '/', '.']) {
		const pos = bruto.indexOf(sep);
		if (pos >= 0) return { numero: apenasDigitos(bruto.slice(0, pos)), sufixo: bruto.slice(pos + 1).replace(/[^0-9Xx]/g, '').toUpperCase() };
	}
	return { numero: apenasDigitos(bruto), sufixo: '' };
}

/**
 * Agência do cadastro: { numero, dv, posto }.
 *  - Sicredi: numero = cooperativa, posto = sufixo (2 dígitos), dv = '' (agência Sicredi não tem dígito);
 *  - outros bancos: numero = agência, dv = 1ª posição do sufixo, posto = ''.
 */
function agencia(texto, banco) {
	const { numero, sufixo } = separar(texto);
	if (codigoBanco(banco) === SICREDI) return { numero, dv: '', posto: apenasDigitos(sufixo) };
	return { numero, dv: sufixo.slice(0, 1), posto: '' };
}

/** Conta do cadastro: { numero, dv } ("17875-1" → 17875 e 1; o dígito vem só depois do hífen, "17.875" é a conta toda). */
function conta(texto) {
	const bruto = String(texto === undefined || texto === null ? '' : texto).trim();
	const pos = bruto.lastIndexOf('-');
	if (pos < 0) return { numero: apenasDigitos(bruto), dv: '' };
	return { numero: apenasDigitos(bruto.slice(0, pos)), dv: bruto.slice(pos + 1).replace(/[^0-9Xx]/g, '').toUpperCase().slice(0, 1) };
}

module.exports = { SICREDI, codigoBanco, agencia, conta, apenasDigitos };
