const { b, T, ErroCobranca, n, semColuna } = require('./comum');

/*
 * Nosso número gerado pelo SAX Web (tip_rece.QUEM_NOSSONUM = 'C'): a mesma sequência do desktop (PROX_NOSSO_NUM),
 * agora com trava (SELECT ... FOR UPDATE na linha do tipo de recebimento), numa transação curta e própria: o número
 * reservado não volta mesmo que o envio ao banco falhe (é reaproveitado na nova tentativa do mesmo título).
 * Pula números que já aparecem em ct_receb.NUM_BLOQUETO do tipo (segurança contra sequência regravada pelo desktop).
 *
 * Banco em que o número do boleto leva o ano (Sicredi: perfil.numeroDaSequencia): PROX_NOSSO_NUM é só o sequencial,
 * como no desktop, e a sequência recomeça em 1 quando acaba (no ano novo os números voltam a ser livres).
 */
async function reservar(tipo, perfil, formatar) {
	return b.emTransacao(null, async (t) => {
		const [l] = await b.consultar(`SELECT IFNULL(PROX_NOSSO_NUM, 1) AS prox, IFNULL(ULT_NOSSO_NUM, 0) AS ult FROM ${T.tipo()} WHERE CODIGO = :tipo FOR UPDATE`, { tipo: n(tipo) }, t);
		if (!l) throw new ErroCobranca(404, `Tipo de recebimento ${tipo} não encontrado.`);
		const anual = !!perfil.numeroDaSequencia;
		const byte = anual ? await byteDoTipo(t, tipo) : '';
		const numeroDe = (seq) => (anual ? perfil.numeroDaSequencia(seq, { byte }) : seq);
		let numero = Math.max(1, n(l.prox));
		// ULT_NOSSO_NUM menor que o próximo número é "sem limite" no desktop (ex.: Caixa da Ingá com 1 e próximo 22882)
		const limite = Math.min(n(l.ult) >= numero ? n(l.ult) : Infinity, perfil.MAX_NOSSO_NUMERO || Infinity);
		let livre = false;
		for (let i = 0; i < (anual ? 500 : 50); i++) {
			if (anual && numero > limite) numero = 1;
			if (numero > limite) throw new ErroCobranca(422, `A faixa de nosso número do tipo de recebimento ${tipo} acabou (último ${limite}). Peça uma nova faixa ao banco e ajuste o convênio.`);
			const [usado] = await b.consultar(`SELECT 1 AS x FROM ${T.receber()} WHERE TIPO_RECEBIMENTO = :tipo AND NUM_BLOQUETO = :nb LIMIT 1`, { tipo: n(tipo), nb: formatar(numeroDe(numero)) }, t);
			const [doMotor] = anual && !usado ? await b.consultar(`SELECT 1 AS x FROM ${T.titulo()} X JOIN ${T.convenio()} C ON C.ID = X.CONVENIO_ID
				WHERE C.TIPO_RECEBIMENTO_ID = :tipo AND X.NOSSO_NUMERO = :nn LIMIT 1`, { tipo: n(tipo), nn: numeroDe(numero) }, t) : [];
			livre = !usado && !doMotor;
			if (livre) break;
			numero += 1;
		}
		if (anual && !livre) throw new ErroCobranca(422, `Os números de boleto deste ano do tipo de recebimento ${tipo} acabaram ou já estão em uso a partir de ${l.prox}. Ajuste o próximo nosso número no convênio ou fale com o ${perfil.nome}.`);
		await b.executar(`UPDATE ${T.tipo()} SET PROX_NOSSO_NUM = :p WHERE CODIGO = :tipo`, { p: anual && numero >= limite ? 1 : numero + 1, tipo: n(tipo) }, t);
		return numeroDe(numero);
	});
}

/** Byte de geração do Sicredi no tipo de recebimento (2 a 9, o mesmo do desktop); vazio = padrão do perfil. */
async function byteDoTipo(t, tipo) {
	try {
		const [l] = await b.consultar(`SELECT IFNULL(BYTE_GERACAO_BOLETO, '') AS byte FROM ${T.tipo()} WHERE CODIGO = :tipo`, { tipo: n(tipo) }, t);
		return String((l && l.byte) || '').trim();
	} catch (e) {
		if (semColuna(e)) return '';
		throw e;
	}
}

module.exports = { reservar };
