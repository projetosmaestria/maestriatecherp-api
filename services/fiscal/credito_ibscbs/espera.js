/*
 * Espera pela Receita (decisão 11 da segunda entrega, docs/fiscal/credencial_cbs.md): a primeira consulta da situação
 * de um pedido (créditos, débitos, pagamentos, recolhimentos e DARF) não acontece antes de
 * solicitado_em + max(tEASegundos, 30) s. A espera é gravada em PROXIMA_VERIFICACAO de cada tabela no pedido, e toda
 * consulta da situação passa pelo verificar da tela, que só reserva o pedido com PROXIMA_VERIFICACAO vencida (a rotina
 * de 5 em 5 minutos, o botão da tela e a validação da integração). Funções puras.
 */

const MINIMA_SEGUNDOS = 30;
// Teto da espera: o limite de 6 horas da validação (regras.LIMITE_HORAS); o tEASegundos acima disso não é esperado inteiro
const MAXIMA_SEGUNDOS = 6 * 3600;

/** Segundos até a primeira consulta da situação, pelo tEASegundos devolvido no pedido (nulo, zero ou negativo = 30 s). */
function esperaInicial(tEASegundos) {
	const s = Number(tEASegundos) > 0 ? Math.ceil(Number(tEASegundos)) : 0;
	return Math.min(Math.max(s, MINIMA_SEGUNDOS), MAXIMA_SEGUNDOS);
}

/** Já pode consultar a situação? decorridos: segundos desde o pedido (nulo = não se sabe; deixa a tela decidir). */
const podeConsultar = (decorridos, tEASegundos) => decorridos === null || decorridos === undefined || Number(decorridos) >= esperaInicial(tEASegundos);

module.exports = { esperaInicial, podeConsultar, MINIMA_SEGUNDOS, MAXIMA_SEGUNDOS };
