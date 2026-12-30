/** Erro de regra dos pagamentos por remessa, com o status HTTP da resposta e os detalhes (erros, codigos). */
class ErroRemessa extends Error {
	constructor(status, message, detalhes = null) {
		super(message);
		this.status = status;
		this.detalhes = detalhes;
	}
}

module.exports = { ErroRemessa };
