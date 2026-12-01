const { b, T, ErroCobranca, n } = require('./comum');

/*
 * Nosso número gerado pelo SAX Web (tip_rece.QUEM_NOSSONUM = 'C'): a mesma sequência do desktop (PROX_NOSSO_NUM),
 * agora com trava (SELECT ... FOR UPDATE na linha do tipo de recebimento), numa transação curta e própria: o número
 * reservado não volta mesmo que o envio ao banco falhe (é reaproveitado na nova tentativa do mesmo título).
 * Pula números que já aparecem em ct_receb.NUM_BLOQUETO do tipo (segurança contra sequência regravada pelo desktop).
 */
async function reservar(tipo, perfil, formatar) {
	return b.emTransacao(null, async (t) => {
		const [l] = await b.consultar(`SELECT IFNULL(PROX_NOSSO_NUM, 1) AS prox, IFNULL(ULT_NOSSO_NUM, 0) AS ult FROM ${T.tipo()} WHERE CODIGO = :tipo FOR UPDATE`, { tipo: n(tipo) }, t);
		if (!l) throw new ErroCobranca(404, `Tipo de recebimento ${tipo} não encontrado.`);
		let numero = Math.max(1, n(l.prox));
		// ULT_NOSSO_NUM menor que o próximo número é "sem limite" no desktop (ex.: Caixa da Ingá com 1 e próximo 22882)
		const limite = Math.min(n(l.ult) >= numero ? n(l.ult) : Infinity, perfil.MAX_NOSSO_NUMERO || Infinity);
		for (let i = 0; i < 50; i++) {
			if (numero > limite) throw new ErroCobranca(422, `A faixa de nosso número do tipo de recebimento ${tipo} acabou (último ${limite}). Peça uma nova faixa ao banco e ajuste o convênio.`);
			const [usado] = await b.consultar(`SELECT 1 AS x FROM ${T.receber()} WHERE TIPO_RECEBIMENTO = :tipo AND NUM_BLOQUETO = :nb LIMIT 1`, { tipo: n(tipo), nb: formatar(numero) }, t);
			if (!usado) break;
			numero += 1;
		}
		await b.executar(`UPDATE ${T.tipo()} SET PROX_NOSSO_NUM = :p WHERE CODIGO = :tipo`, { p: numero + 1, tipo: n(tipo) }, t);
		return numero;
	});
}

module.exports = { reservar };
