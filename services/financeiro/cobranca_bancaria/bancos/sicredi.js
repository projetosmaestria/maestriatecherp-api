const cnab400 = require('../cnab400');
const { ErroCobranca, hoje } = require('../comum');

/*
 * Sicredi (748): cobrança registrada por arquivo CNAB 400 (remessa e retorno em bancos/sicredi_cnab400.js), como o SAX
 * desktop. Layout: docs/manuais/bancos/sicredi/cnab400_cobranca.md (manual oficial 3.0, de fevereiro/2026).
 *
 * Nosso número: AA/BNNNNN-D = ano (2) + byte de geração (2 a 9; o 1 é dos boletos impressos pela cooperativa) +
 * sequencial (5) + DV módulo 11 (pesos 2 a 9) sobre cooperativa (4) + posto (2) + beneficiário (5) + AA + B + NNNNN
 * (resultado 10 ou 11 → 0). Como o desktop, ct_receb.NUM_BLOQUETO guarda "26/203679-7".
 * No motor o número do boleto é ano + byte + sequencial (26203679), que não se repete quando a sequência de 5 dígitos
 * recomeça; tip_rece.PROX_NOSSO_NUM continua sendo só o sequencial, o mesmo do desktop (numeroDaSequencia).
 *
 * A cooperativa e o posto vêm da agência da conta movimento ("0723.34"); o beneficiário (5) é o "cedente" do desktop.
 * Campo livre: 1 (com registro) + 1 (carteira simples) + nosso número com DV (9) + cooperativa (4) + posto (2) +
 * beneficiário (5) + 1 (tem valor) + 0 + DV módulo 11 (resto 0 ou 1 → 0).
 */

const CODIGO = '748';
const NOME = 'Sicredi';
const BYTE = '2';
/** Sequencial de 5 dígitos (PROX_NOSSO_NUM). */
const MAX_NOSSO_NUMERO = 99999;

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

/** Cooperativa (4) e posto (2) da agência da conta: "0723.34", "0723-34" ou "072334". */
function agenciaDe(agencia) {
	const t = String(agencia ?? '').trim();
	const m = t.match(/^(\d{1,4})\D+(\d{1,2})$/) || t.match(/^(\d{4})(\d{2})$/);
	if (!m || !(Number(m[1]) > 0)) throw new ErroCobranca(422, 'Informe na conta movimento do tipo de recebimento a agência do Sicredi com o posto, no formato cooperativa.posto (ex.: 0165.02).');
	return { cooperativa: m[1].padStart(4, '0'), posto: m[2].padStart(2, '0') };
}

/** Código do beneficiário (5 dígitos). */
function codigoBeneficiario(numeroCliente) {
	const c = soDigitos(numeroCliente).replace(/^0+/, '');
	if (!c || c.length > 5) throw new ErroCobranca(422, 'Informe o código do beneficiário no Sicredi (até 5 dígitos).');
	return c.padStart(5, '0');
}

/** Módulo 11, pesos 2 a 9: 11 − resto; 10 ou 11 → 0. */
function modulo11(numero) {
	const r = 11 - cnab400.restoModulo11(numero);
	return r > 9 ? 0 : r;
}

/** Nosso número de 8 posições (ano + byte + sequencial), sem o DV. */
function nossoNumero8(numero) {
	const d = soDigitos(numero).padStart(8, '0');
	if (d.length !== 8 || !/^\d{2}[1-9]/.test(d) || Number(d.slice(3)) <= 0) throw new ErroCobranca(422, `Nosso número do Sicredi inválido: "${numero}" (ano, byte e 5 dígitos).`);
	return d;
}

/** DV do nosso número. */
function dv(numero, { agencia, numeroCliente }) {
	const a = agenciaDe(agencia);
	return modulo11(`${a.cooperativa}${a.posto}${codigoBeneficiario(numeroCliente)}${nossoNumero8(numero)}`);
}

/** Texto gravado em ct_receb.NUM_BLOQUETO, igual ao desktop: 26/203679-7. */
function formatarNossoNumero(numero, { agencia, numeroCliente } = {}) {
	const n8 = nossoNumero8(numero);
	return `${n8.slice(0, 2)}/${n8.slice(2)}-${dv(n8, { agencia, numeroCliente })}`;
}

/** Número (ano + byte + sequencial) de um NUM_BLOQUETO do desktop ou do SAX Web; null se não reconhece. */
function lerNossoNumero(textoGravado) {
	const m = String(textoGravado ?? '').trim().replace(/\s+/g, '').match(/^(\d{2})\/?([1-9]\d{5})(?:-?\d)?$/);
	return m ? Number(`${m[1]}${m[2]}`) || null : null;
}

/** Número do boleto a partir da sequência do tipo (PROX_NOSSO_NUM): ano de hoje + byte + sequencial. */
function numeroDaSequencia(sequencia, { byte, dia = hoje() } = {}) {
	return Number(`${String(dia).slice(2, 4)}${/^[2-9]$/.test(String(byte || '')) ? byte : BYTE}${String(sequencia).padStart(5, '0')}`);
}

/** Sequência usada por um número de boleto deste ano; 0 quando é de outro ano (a sequência pode recomeçar). */
function sequenciaDoNumero(numero, { dia = hoje() } = {}) {
	const d = soDigitos(numero).padStart(8, '0');
	return d.length === 8 && d.slice(0, 2) === String(dia).slice(2, 4) ? Number(d.slice(3)) : 0;
}

/** "Agência/Código do beneficiário" impresso no boleto: AAAA.PP.CCCCC. */
function campoBeneficiario(convenio) {
	const a = agenciaDe(convenio.conta && convenio.conta.agencia);
	return `${a.cooperativa}.${a.posto}.${codigoBeneficiario(convenio.numero_cliente)}`;
}

/** Campo livre (25 posições). */
function campoLivre(convenio, nossoNumero) {
	const agencia = convenio.conta && convenio.conta.agencia;
	const a = agenciaDe(agencia);
	const n8 = nossoNumero8(nossoNumero);
	const base = `11${n8}${dv(n8, { agencia, numeroCliente: convenio.numero_cliente })}${a.cooperativa}${a.posto}${codigoBeneficiario(convenio.numero_cliente)}10`;
	return `${base}${modulo11(base)}`;
}

/** Código de barras (44) e linha digitável (47). */
function codigoBarras({ convenio, nossoNumero, valor, vencimento }) {
	return cnab400.codigoBarras({ banco: CODIGO, valor, vencimento, campoLivre: campoLivre(convenio, nossoNumero) });
}

/** Confere o código do beneficiário ao gravar o convênio ('' = ok). */
const conferirNumeroCliente = (v) => (soDigitos(v).replace(/^0+/, '').length > 5 ? 'O código do beneficiário no Sicredi tem até 5 dígitos.' : '');

module.exports = {
	codigo: CODIGO, nome: NOME,
	// O CNAB 400 do Sicredi não tem instrução para alterar o valor do boleto (baixa o atual e emite um novo: registro.js),
	// nem marca de arquivo de teste, nem o prazo de baixa automática
	capacidades: { api: false, cnab240: false, cnab400: true, pix: false, alterarValor: false, arquivoTeste: false, prazoBaixa: false },
	rotuloNumeroCliente: 'o código do beneficiário no Sicredi (5 dígitos)',
	MAX_NOSSO_NUMERO, dv, modulo11, formatarNossoNumero, lerNossoNumero, nossoNumero8, numeroDaSequencia, sequenciaDoNumero,
	agenciaDe, codigoBeneficiario, conferirNumeroCliente, campoBeneficiario, carteiraImpressa: () => '1', campoLivre, codigoBarras,
	cnab400: require('./sicredi_cnab400'),
};
