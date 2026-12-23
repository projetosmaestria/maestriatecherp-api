/*
 * CIOT, NCM e pagamento do frete no MDF-e: o que a SEFAZ exige conforme o tipo de emitente e a carga. Funções puras, usadas
 * pelo cadastro (regras.js e gravacao.js) e pela prévia da transmissão (services/fiscal/sysnf/mdfe_payload.js), para as duas
 * telas darem a mesma resposta. Regras oficiais:
 *   - NT 2026.001 v1.00 (produção em 23/11/2026), rejeição 684: CIOT obrigatório no transporte para terceiros;
 *   - NT 2025.001 v1.03, rejeições 301 e 302: no transporte para terceiros com um único documento (carga lotação), o NCM do
 *     produto predominante e as informações de pagamento são obrigatórios;
 *   - rejeições 303 e 304 (TAC ou equiparado) são facultativas e dependem do RNTRC na ANTT: só orientam (avisos).
 * Transporte para terceiros: modal rodoviário e tipo de emitente 1, 3, ou 2 com o tipo de transportador (tpTransp) no XML. O
 * tpTransp só vai no XML quando o veículo não é do emitente: carga própria em veículo próprio não tem nenhuma das exigências.
 */

const texto = (v) => String(v ?? '').trim();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');

/** 7 aparece em MDF-e antigos, que o desktop transmitia como rodoviário. */
const rodoviario = (modal) => ['1', '7'].includes(texto(modal));

/** tpTransp do XML: só quando o veículo não é do emitente ('' = a tag não vai). */
const tpTransp = ({ transportador, veiculo_proprio: proprio }) => (!proprio && ['1', '2', '3'].includes(texto(transportador)) ? texto(transportador) : '');

/** { modal, emitente, transportador, veiculo_proprio } → true quando valem CIOT, NCM e pagamento. */
function transporteParaTerceiros(d) {
	if (!rodoviario(d.modal)) return false;
	const emitente = texto(d.emitente);
	return emitente === '1' || emitente === '3' || (emitente === '2' && tpTransp(d) !== '');
}

/** Carga lotação: um único documento no MDF-e inteiro. */
const cargaLotacao = (quantidade) => Number(quantidade) === 1;

/** Problemas que dependem só do que está na tela: CIOT e NCM. */
function conferirCiotNcm(d) {
	if (!transporteParaTerceiros(d)) return [];
	const problemas = [];
	if (!(Number(d.ciots) > 0)) problemas.push('Informe o CIOT: ele é obrigatório no transporte de carga para terceiros (rejeição 684 da SEFAZ).');
	if (cargaLotacao(d.documentos) && digitos(d.ncm).length !== 8) {
		problemas.push('Informe o NCM do produto predominante: com um único documento (carga lotação), ele é obrigatório (rejeição 301 da SEFAZ).');
	}
	return problemas;
}

const semConta = (pagamentos) => (pagamentos || []).filter((p) => p.parcelas.length && !p.banco);
const ONDE_INFORMAR = 'preencha "Pagamento do frete" no MDF-e ou informe-os na conta do tipo de recebimento das parcelas do CT-e ou na "Conta padrão PIX" do cadastro da empresa (banco com 3 a 5 números e agência com até 10).';

/**
 * Problemas do pagamento do frete. `pagamentos`: um por CT-e próprio do MDF-e (pagamento.js): { numero, parcelas: [], banco }.
 * Só a carga lotação exige o pagamento (302); com mais documentos, o CT-e sem conta vai sem o infPag e a prévia avisa.
 * `informado`: há pagamento gravado no próprio MDF-e (pagamento_frete.js): ele satisfaz a exigência e o do CT-e não é usado.
 */
function conferirPagamento(d, pagamentos, { informado = false } = {}) {
	if (informado || !transporteParaTerceiros(d) || !cargaLotacao(d.documentos)) return [];
	if (!(pagamentos || []).some((p) => p.parcelas.length)) {
		return ['Faltam as informações de pagamento do frete: com um único documento (carga lotação), elas são obrigatórias (rejeição 302 da SEFAZ). Informe em "Pagamento do frete" no MDF-e ou as parcelas do CT-e da empresa.'];
	}
	return semConta(pagamentos).map((p) => `O pagamento do frete do CT-e ${p.numero} está sem banco e agência: ${ONDE_INFORMAR}`);
}

/** Avisos dos CT-e cujo pagamento não vai no MDF-e por falta de conta (fora da carga lotação, em que isso impede). */
function avisosPagamento(d, pagamentos, { informado = false } = {}) {
	if (informado || !transporteParaTerceiros(d) || cargaLotacao(d.documentos)) return [];
	return semConta(pagamentos).map((p) => `O pagamento do frete do CT-e ${p.numero} não será enviado, porque está sem banco e agência: ${ONDE_INFORMAR}`);
}

/** Orientação que não impede: o sistema não sabe se o transportador é TAC (cadastro do RNTRC na ANTT). */
function avisosTac(d, { temPagamento }) {
	if (!rodoviario(d.modal)) return [];
	const falta = [Number(d.ciots) > 0 ? '' : 'o CIOT', temPagamento ? '' : 'o pagamento com os dados bancários'].filter(Boolean);
	if (!falta.length) return [];
	return [`Se o RNTRC for de TAC ou equiparado, a SEFAZ pode exigir ${falta.join(' e ')} (rejeições 303 e 304).`];
}

module.exports = { rodoviario, tpTransp, transporteParaTerceiros, cargaLotacao, conferirCiotNcm, conferirPagamento, avisosPagamento, avisosTac };
