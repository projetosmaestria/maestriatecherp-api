const cnab240 = require('../cnab240');
const { ErroCobranca } = require('../comum');

/*
 * Caixa Econômica Federal (104): cobrança registrada SIGCB, sem API — só CNAB 240 (remessa e retorno, em
 * bancos/caixa_cnab240.js). Layout: docs/manuais/bancos/caixa/cnab240_sigcb_cobranca.md (manual oficial de abril/2017).
 *
 * Nosso número (nota G069, seção 5.1 do levantamento): 17 posições = modalidade "14" (registrada, emissão pelo
 * beneficiário) + 15 dígitos livres; o DV é módulo 11 com pesos 2 a 9 sobre os 17 dígitos (resultado > 9 → 0).
 * O desktop grava em ct_receb.NUM_BLOQUETO "14" + 15 dígitos + "-" + DV (ex.: 14000000000022878-3); no motor o
 * número é só a parte livre (22878) — na remessa vai sem DV (P 41-42 modalidade + 43-57 número).
 *
 * Código de barras (seção 5.3): campo livre = código do beneficiário (6) + DV (módulo 11) + nosso número em partes
 * (posições 3-5, 1ª, 6-8, 2ª, 9-17) + DV do campo livre (módulo 11 sobre as 24 posições anteriores).
 * Código do beneficiário de 7 dígitos (layout 107/067) não está no manual de 2017: recusado até a Caixa confirmar.
 */

const CODIGO = '104';
const NOME = 'Caixa';
/** Modalidade da carteira SIGCB: 14 = registrada, emissão pelo beneficiário (a única usada pelo SAX Web). */
const MODALIDADE = '14';
/** 15 dígitos livres do nosso número. */
const MAX_NOSSO_NUMERO = 999999999999999;

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

/** Módulo 11 da Caixa (notas G009-G012): pesos 2 a 9 da direita para a esquerda; 11 − resto, maior que 9 → 0. */
function modulo11(numero) {
	const r = 11 - cnab240.restoModulo11(numero);
	return r > 9 ? 0 : r;
}

/** DV do nosso número de 17 posições (modalidade + 15 dígitos). */
const dv = (numero17) => modulo11(soDigitos(numero17));

/** Nosso número de 17 posições (sem DV) a partir dos 15 dígitos livres. */
function nossoNumero17(numero) {
	const d = soDigitos(numero);
	if (!d || Number(d) <= 0 || d.length > 15) throw new ErroCobranca(422, `Nosso número da Caixa inválido: "${numero}" (até 15 dígitos).`);
	return `${MODALIDADE}${d.padStart(15, '0')}`;
}

/**
 * Texto gravado em ct_receb.NUM_BLOQUETO, igual ao desktop: 14 + 15 dígitos + "-" + DV (ex.: 14000000000022878-3).
 * O segundo parâmetro ({ agencia, numeroCliente }) é da interface dos perfis; a Caixa não usa no DV.
 */
function formatarNossoNumero(numero) {
	const n17 = nossoNumero17(numero);
	return `${n17}-${dv(n17)}`;
}

/**
 * Número (os 15 dígitos livres) de um NUM_BLOQUETO gravado pelo desktop ou pelo SAX Web; null se não reconhece.
 * Aceita "14000000000022878-3", "14000000000022878" (17 posições sem DV) e só o número ("22878").
 */
function lerNossoNumero(textoGravado) {
	const t = String(textoGravado ?? '').trim().replace(/\s+/g, '');
	if (!t) return null;
	let m = t.match(/^(\d{17})-\d$/);
	if (m) return /^[12][1-4]/.test(m[1]) ? Number(m[1].slice(2)) || null : null;
	m = t.match(/^(\d{17})$/);
	if (m && /^[12][1-4]/.test(m[1])) return Number(m[1].slice(2)) || null;
	m = t.match(/^(\d{1,15})$/);
	return m ? Number(m[1]) || null : null;
}

/** Código do beneficiário (6 dígitos); 7 dígitos ainda não suportado (layout 107/067 fora do manual de 2017). */
function codigoBeneficiario(convenio) {
	const c = soDigitos(convenio && (convenio.numero_cliente ?? convenio.numeroCliente)).replace(/^0+(?=\d{6})/, '');
	if (!c || Number(c) <= 0) throw new ErroCobranca(422, 'Informe o código do beneficiário da Caixa no convênio.');
	if (c.length > 6) throw new ErroCobranca(422, `O código do beneficiário da Caixa ${c} tem 7 dígitos (layout 107/067), ainda não aceito pelo MaestriaTech: confirme o layout com a Caixa.`);
	return c.padStart(6, '0');
}

/** DV do código do beneficiário (módulo 11). */
const dvBeneficiario = (codigo6) => modulo11(codigo6);

/** "Agência/Código do beneficiário" impresso no boleto: AAAA/CCCCCC-D (agência sem DV). */
function campoBeneficiario({ agencia, numeroCliente }) {
	const cod = codigoBeneficiario({ numeroCliente });
	const ag = soDigitos(String(agencia ?? '').split('-')[0]).slice(-4).padStart(4, '0');
	return `${ag}/${cod}-${dvBeneficiario(cod)}`;
}

/** Campo livre SIGCB (25 posições). */
function campoLivre(convenio, nossoNumero) {
	const cod = codigoBeneficiario(convenio);
	const n17 = nossoNumero17(nossoNumero);
	const base = `${cod}${dvBeneficiario(cod)}${n17.slice(2, 5)}${n17.slice(0, 1)}${n17.slice(5, 8)}${n17.slice(1, 2)}${n17.slice(8, 17)}`;
	return `${base}${modulo11(base)}`;
}

/** Código de barras (44) e linha digitável (47). */
function codigoBarras({ convenio, nossoNumero, valor, vencimento }) {
	return cnab240.codigoBarras({ banco: CODIGO, valor, vencimento, campoLivre: campoLivre(convenio, nossoNumero) });
}

module.exports = {
	codigo: CODIGO, nome: NOME, capacidades: { api: false, cnab240: true, pix: false },
	MODALIDADE, MAX_NOSSO_NUMERO, dv, modulo11, formatarNossoNumero, lerNossoNumero, nossoNumero17,
	codigoBeneficiario, dvBeneficiario, campoBeneficiario, campoLivre, codigoBarras,
	cnab240: require('./caixa_cnab240'),
};
