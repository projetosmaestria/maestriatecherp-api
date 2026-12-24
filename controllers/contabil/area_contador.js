const helper = require('../../utils/helper.util');
const area = require('../../services/contabil/area_contador');

/*
 * Contábil e Escrita > Tela inicial (área do contador): só a parte HTTP. Regras em services/contabil/area_contador.
 * Sem permissão própria, como as outras telas iniciais: cada bloco confere a da tela de origem (documentos 368.01, SPED
 * 383.01, competência 163.01) e, sem ela, volta bloqueado.
 */
module.exports.index = async (req, res) => {
	try {
		res.json({ data: await area.montar(req, req.query, (codigo) => helper.verificarPermissao(codigo, req.userId).then((v) => !!v)) });
	} catch (erro) {
		if (erro instanceof area.ErroArea) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
		console.error('Área do contador: erro ao carregar:', erro);
		return res.status(500).json({ message: 'Não foi possível carregar a situação do mês.' });
	}
};
