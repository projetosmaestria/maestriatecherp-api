const helper = require('../../utils/helper.util');
const conferencia = require('../../services/contabil/conferencia_mes');

/*
 * Contábil e Escrita > SPED > Conferência do mês: só a parte HTTP. Regras em services/contabil/conferencia_mes. Só lê. Sem
 * permissão própria: cada bloco confere a da tela de origem (BLOCOS) e, sem ela, os itens dele voltam BLOQUEADO.
 */
module.exports.show = async (req, res) => {
	try {
		res.json({ data: await conferencia.conferir(req, req.params.bloco, req.query, (codigo) => helper.verificarPermissao(codigo, req.userId).then((v) => !!v)) });
	} catch (erro) {
		if (erro instanceof conferencia.ErroConferencia) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
		console.error(`Conferência do mês: erro ao conferir (${req.params.bloco}):`, erro);
		return res.status(500).json({ message: 'Não foi possível conferir este item.' });
	}
};
