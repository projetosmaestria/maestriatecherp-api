/*
 * Erro dos serviços de documento do SysNF (NFS-e, NFC-e e NF-e): `status` é o código HTTP que a API devolve ao cliente e
 * `extra` carrega o que a tela precisa (situacao, codigo, erros...). A mensagem nunca leva token, certificado nem senha.
 */
class ErroDocumento extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

/**
 * Traduz o erro do cliente HTTP (ErroSysnf) para a resposta da API do SAX Web: 401/403 do SysNF (token recusado) viram 502
 * para não parecer falha do login do usuário; 404 e 409 seguem; os demais 4xx viram 422; erro de rede e 5xx, 502/504.
 */
function traduzir(e) {
	if (e instanceof ErroDocumento) return e;
	const s = Number(e && e.status) || 0;
	let status = 502;
	if (e && e.rede) status = 504;
	else if (s === 404) status = 404;
	else if (s === 409) status = 409;
	else if (s >= 400 && s < 500 && s !== 401 && s !== 403) status = 422;
	else if (s === 504) status = 504;
	return new ErroDocumento(status, e.message, {
		codigo: (e && e.codigo) || null,
		erros: (e && e.erros) || [],
		campos: (e && e.campos) || [],
	});
}

module.exports = { ErroDocumento, traduzir };
