const b = require('./banco');
const boletos = require('../cobranca_bancaria/exclusao');

/*
 * Baixa de recebimentos pela tela quando o título tem boleto registrado no banco e ainda não baixado (chamado 52496:
 * cliente que paga por Pix). Como o SAX desktop (_Shared/BAIXAR_RECEBER.pas, "Baixa Via API"): a baixa do boleto é pedida
 * ao banco antes de baixar o título, sem permissão à parte; boleto que o banco já baixou não atrapalha; se o banco recusar,
 * o usuário decide se baixa o título assim mesmo (o boleto não é marcado como baixado).
 *   1. a baixa inteira é simulada (as mesmas conferências, desfeitas no fim), para não baixar o boleto de um título que
 *      não vai ser baixado;
 *   2. boleto do SAX desktop: pede a baixa ao banco e marca BAIXADO_API = 'S';
 *   3. baixa o título;
 *   4. boleto da cobrança do SAX Web: a varredura comanda a baixa no banco logo depois, com novas tentativas.
 */

/** Boletos em aberto no banco, por título: { pelo_saxweb: a baixa é pedida ao banco por aqui, motivo: por que não é }. */
async function situacao(codigos) {
	const a = await boletos.analisar(codigos);
	return new Map([
		...a.motor.map((x) => [x.codigo, { pelo_saxweb: true, motivo: '' }]),
		...a.baixar.map((x) => [x.codigo, { pelo_saxweb: true, motivo: '' }]),
		...a.impedem.map((x) => [x.codigo, { pelo_saxweb: false, motivo: x.razao }]),
	]);
}

const ident = (x) => `título ${x.codigo}${x.documento ? ` (doc. ${x.documento})` : ''}`;

/**
 * Baixa com o boleto do banco. `baixar(opcoes)` faz a baixa do título (receber.baixar com o pedido); `semBanco`: o usuário
 * confirmou baixar mesmo com boleto que o banco não baixou. Sem a confirmação, 409 { boleto_nao_baixado: true, boletos }.
 * Devolve o resultado da baixa com boletos_banco: { pedidos: [codigo], em_aberto: [{ codigo, documento, motivo }] }.
 */
async function baixarComBoleto(codigos, baixar, { semBanco = false } = {}) {
	const a = await boletos.analisar(codigos);
	if (!a.registrados.length) return { ...(await baixar({})), boletos_banco: { pedidos: [], em_aberto: [] } };

	await baixar({ simular: true });
	const emAberto = a.impedem.map((x) => ({ codigo: x.codigo, documento: x.documento, motivo: x.razao }));
	const recusar = () => {
		if (!emAberto.length || semBanco) return;
		throw new b.ErroBaixa(409, `Nenhum título foi baixado: o boleto não foi baixado no banco. ${emAberto.map((x) => `${ident(x)}: ${x.motivo}`).join('; ')}.`,
			{ boleto_nao_baixado: true, boletos: emAberto });
	};
	recusar(); // sem saída para algum boleto: pergunta antes de mexer nos outros
	const noBanco = a.baixar.length ? await boletos.baixarNoBanco(a.baixar) : { baixados: [], falhas: [] };
	emAberto.push(...noBanco.falhas);
	recusar();

	let r;
	try {
		r = await baixar({});
	} catch (e) {
		// O título mudou entre a simulação e a baixa: o boleto já saiu do banco e o usuário precisa saber
		if (noBanco.baixados.length && e instanceof b.ErroBaixa) e.message += ` Atenção: o boleto já foi baixado no banco (título ${noBanco.baixados.join(', ')}).`;
		throw e;
	}
	if (a.motor.length) boletos.baixarDoMotor(a.motor).catch((e) => console.error('[Cobrança registrada] Baixa após a baixa do título:', e.message));
	return { ...r, boletos_banco: { pedidos: [...noBanco.baixados, ...a.motor.map((x) => x.codigo)], em_aberto: emAberto } };
}

module.exports = { situacao, baixarComBoleto };
