const tributacao = require('../../services/fiscal/tributacao');
const ibscbsDigitado = require('../../services/fiscal/tributacao/ibscbs_digitado');

/*
 * POST /fiscal/impostos — cálculo de impostos de uma operação (services/fiscal/tributacao; contrato em
 * docs/fiscal/07_endpoint.md). Só calcula, não grava. Sem permissão própria (é a consulta que as telas de pedido,
 * orçamento e nota usam), mas a empresa precisa estar entre as liberadas ao usuário (404 se não estiver).
 *
 * Respostas: 200 com o cálculo; 422 { message, erros: [...] } com todos os problemas da entrada; 404 empresa não
 * encontrada ou não liberada; 503 falha inesperada (ex.: banco indisponível).
 */
/** CSTs e classificações tributárias para digitar o IBS/CBS do item. */
module.exports.opcoesIbsCbs = async function (req, res) {
	try {
		res.json(await ibscbsDigitado.opcoes());
	} catch (erro) {
		console.error('[fiscal/impostos/ibscbs]', erro && erro.message ? erro.message : erro);
		res.status(503).json({ message: 'Não foi possível carregar as tabelas do IBS/CBS. Tente novamente.' });
	}
};

module.exports.calcular = async function (req, res) {
	try {
		const r = await tributacao.calcular(req.body, { req });
		res.json(r);
	} catch (erro) {
		if (erro instanceof tributacao.ErroCalculo) {
			return res.status(erro.status || 422).json({ message: erro.message, erros: erro.detalhes || [] });
		}
		console.error('[fiscal/impostos]', erro && erro.message ? erro.message : erro);
		res.status(503).json({ message: 'Não foi possível calcular os impostos. Tente novamente.' });
	}
};
