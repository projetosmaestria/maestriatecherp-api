const cnab400 = require('../cnab400');
const { ErroCobranca } = require('../comum');

/*
 * Bradesco (237): cobrança registrada por arquivo CNAB 400 (remessa e retorno em bancos/bradesco_cnab400.js), como o SAX
 * desktop. Layout: docs/manuais/bancos/bradesco/cnab400_cobranca.md (manual oficial, versão de março/2023).
 *
 * Nosso número: 11 dígitos + DV módulo 11 com pesos 2 a 7 sobre carteira (2) + número (11); resto 1 dá "P" e resto 0 dá
 * "0". O desktop grava em ct_receb.NUM_BLOQUETO "carteira/número-DV" (ex.: 09/00000000003-8).
 *
 * Campo livre: agência (4, sem DV) + carteira (2) + nosso número (11) + conta (7, sem DV) + "0".
 * Código da empresa (header, 20 posições): fornecido pelo Bradesco no cadastro do cliente; é o "cedente" do desktop.
 */

const CODIGO = '237';
const NOME = 'Bradesco';
const CARTEIRA = '09';
const MAX_NOSSO_NUMERO = 99999999999;

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

function carteiraDe(carteira) {
	const c = soDigitos(carteira).replace(/^0+/, '');
	if (c.length > 2) throw new ErroCobranca(422, `Carteira do Bradesco inválida: "${carteira}" (2 dígitos, ex.: 09).`);
	return c ? c.padStart(2, '0') : CARTEIRA;
}

/** DV do nosso número: módulo 11, pesos 2 a 7, sobre carteira + número. */
function dv(numero, carteira = CARTEIRA) {
	const r = cnab400.restoModulo11(`${carteiraDe(carteira)}${nossoNumero11(numero)}`, [2, 3, 4, 5, 6, 7]);
	if (r === 0) return '0';
	return r === 1 ? 'P' : String(11 - r);
}

function nossoNumero11(numero) {
	const d = soDigitos(numero);
	if (!(Number(d) > 0) || Number(d) > MAX_NOSSO_NUMERO) throw new ErroCobranca(422, `Nosso número do Bradesco inválido: "${numero}" (até 11 dígitos).`);
	return String(Number(d)).padStart(11, '0');
}

/** Texto gravado em ct_receb.NUM_BLOQUETO, igual ao desktop: 09/00000000003-8. */
function formatarNossoNumero(numero, { carteira } = {}) {
	return `${carteiraDe(carteira)}/${nossoNumero11(numero)}-${dv(numero, carteira)}`;
}

/** Número (11 dígitos) de um NUM_BLOQUETO do desktop ou do SAX Web; null se não reconhece. */
function lerNossoNumero(textoGravado) {
	const t = String(textoGravado ?? '').trim().toUpperCase().replace(/\s+/g, '');
	const m = t.match(/^(?:\d{2,3}\/)?(\d{1,11})(?:-[\dP])?$/);
	return m ? Number(m[1]) || null : null;
}

/** Agência (sem DV, 4 dígitos) e DV da conta movimento (ex.: 1234-5). */
function agenciaDe(convenio) {
	const [ag, dvAg = ''] = String((convenio && convenio.conta && convenio.conta.agencia) ?? '').trim().split('-');
	const agencia = soDigitos(ag).replace(/^0+/, '');
	if (!agencia || agencia.length > 4) throw new ErroCobranca(422, 'Informe a agência do Bradesco na conta movimento do tipo de recebimento, com o dígito separado por hífen (ex.: 1234-5).');
	return { agencia: agencia.padStart(4, '0'), dv: dvAg.trim().toUpperCase().slice(0, 1) };
}

/**
 * Conta (7 dígitos) e DV: a conta corrente do convênio (só dígitos, com o DV no fim). A conta movimento ("0012345-P")
 * só entra quando é a mesma conta, porque guarda o DV que é letra.
 */
function contaDe(convenio) {
	const doConvenio = soDigitos(convenio && convenio.conta_corrente).replace(/^0+/, '');
	const [base, dvConta = ''] = String((convenio && convenio.conta && convenio.conta.numero) ?? '').trim().toUpperCase().split('-');
	const numero = soDigitos(base).replace(/^0+/, '');
	const digito = dvConta.trim().slice(0, 1);
	let r = { conta: doConvenio.slice(0, -1), dv: doConvenio.slice(-1) };
	if (numero && digito && (!doConvenio || doConvenio === `${numero}${soDigitos(digito)}`)) r = { conta: numero, dv: digito };
	if (!r.conta || r.conta.length > 7) throw new ErroCobranca(422, 'Informe a conta corrente do Bradesco com o dígito (até 7 números mais o dígito).');
	return { conta: r.conta.padStart(7, '0'), dv: r.dv };
}

/** "Agência/Código do beneficiário" impresso no boleto: agência-D/conta-D. */
function campoBeneficiario(convenio) {
	const a = agenciaDe(convenio);
	const c = contaDe(convenio);
	return `${a.agencia}${a.dv ? `-${a.dv}` : ''}/${c.conta}-${c.dv}`;
}

/** Campo livre (25 posições). */
function campoLivre(convenio, nossoNumero) {
	return `${agenciaDe(convenio).agencia}${carteiraDe(convenio.carteira)}${nossoNumero11(nossoNumero)}${contaDe(convenio).conta}0`;
}

/** Código de barras (44) e linha digitável (47). */
function codigoBarras({ convenio, nossoNumero, valor, vencimento }) {
	return cnab400.codigoBarras({ banco: CODIGO, valor, vencimento, campoLivre: campoLivre(convenio, nossoNumero) });
}

/** Confere o código da empresa ao gravar o convênio ('' = ok). */
const conferirNumeroCliente = (v) => (soDigitos(v).length > 20 ? 'O código da empresa no Bradesco tem até 20 dígitos.' : '');

module.exports = {
	codigo: CODIGO, nome: NOME, capacidades: { api: false, cnab240: false, cnab400: true, pix: false },
	rotuloNumeroCliente: 'o código da empresa no Bradesco (o que o banco informou para a cobrança por arquivo)',
	MAX_NOSSO_NUMERO, dv, formatarNossoNumero, lerNossoNumero, nossoNumero11, carteiraDe, agenciaDe, contaDe, conferirNumeroCliente,
	campoBeneficiario, carteiraImpressa: carteiraDe, campoLivre, codigoBarras,
	cnab400: require('./bradesco_cnab400'),
};
