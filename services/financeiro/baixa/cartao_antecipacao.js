const b = require('./banco');

/*
 * Gravações da antecipação de cartões nos recebíveis (cartao_mvtos) e na comissão pelo cartão, do serviço único de
 * baixa (CadAntecipaCartao.pas / AntecipaCartoes.pas do desktop). Quem chama (services/financeiro/antecipacao_cartao)
 * trava e confere a antecipação e os recebíveis e roda tudo numa transação:
 *
 *   reservar(t, antecipacao, lista)              COD_ANTECIPACAO dos recebíveis escolhidos (antecipação em aberto)
 *   liberar(t, antecipacao, { exceto })          volta COD_ANTECIPACAO = 0 (todos ou os que saíram da lista `exceto`)
 *   marcarBaixados(t, antecipacao, baixado)      BAIXADO = 'S' ao efetuar / 'N' ao estornar
 *   liberarComissao(t, lista, data)              comissão liberada pelo cartão (parâmetro P + ACC) ao efetuar
 *   bloquearComissao(t, lista)                   comissão ainda não paga bloqueada de novo ao estornar
 */

function reservar(t, antecipacao, lista) {
	return b.executar(`UPDATE ${b.FIN()}.cartao_mvtos SET COD_ANTECIPACAO = :id WHERE CODIGO IN (:lista)`, { id: antecipacao, lista }, t);
}

function liberar(t, antecipacao, { exceto = null } = {}) {
	if (exceto && exceto.length) {
		return b.executar(`UPDATE ${b.FIN()}.cartao_mvtos SET COD_ANTECIPACAO = 0 WHERE COD_ANTECIPACAO = :codigo AND CODIGO NOT IN (:lista)`, { codigo: antecipacao, lista: exceto }, t);
	}
	return b.executar(`UPDATE ${b.FIN()}.cartao_mvtos SET COD_ANTECIPACAO = 0 WHERE COD_ANTECIPACAO = :codigo`, { codigo: antecipacao }, t);
}

function marcarBaixados(t, antecipacao, baixado) {
	return b.executar(`UPDATE ${b.FIN()}.cartao_mvtos SET BAIXADO = '${baixado ? 'S' : 'N'}' WHERE COD_ANTECIPACAO = :codigo`, { codigo: antecipacao }, t);
}

function liberarComissao(t, lista, data) {
	if (!lista.length) return 0;
	return b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'S', DATA_LIB = :data WHERE CARTAO_MVTOS_ID IN (:lista)`, { data, lista }, t);
}

function bloquearComissao(t, lista) {
	if (!lista.length) return 0;
	return b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N', DATA_LIB = '0000-00-00' WHERE CARTAO_MVTOS_ID IN (:lista) AND COMIS_PAGA = 0`, { lista }, t);
}

module.exports = { reservar, liberar, marcarBaixados, liberarComissao, bloquearComissao };
