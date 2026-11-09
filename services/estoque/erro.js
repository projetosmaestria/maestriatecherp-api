/** Erro da rotina de estoque (422/409/503), com a lista dos problemas. Compartilhado por movimento.js e lotes.js. */
class ErroEstoque extends Error {
	constructor(status, message, problemas = []) {
		super(message);
		this.status = status;
		this.problemas = problemas;
	}
}

module.exports = { ErroEstoque };
