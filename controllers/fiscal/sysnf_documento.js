const helper = require('../../utils/helper.util');
const faturamentos = require('../financeiro/faturamento_acoes');
const roteador = require('../../services/fiscal/sysnf/roteador');

/*
 * Fiscal > SysNF: situação fiscal de um faturamento para a tela do faturamento (qual documento é, se a empresa o emite pelo SysNF
 * e como está). Só leitura: não exige a permissão 033.20 (quem vê o faturamento vê a situação); as ações têm as suas rotas e permissão.
 * Rota GET /sysnf/faturamento/:id (routes/fiscal/sysnf.js).
 */
exports.documento = async (req, res) => {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		if (!Number.isInteger(codigo) || codigo <= 0) return res.status(422).json({ message: 'Faturamento inválido.' });
		if (!(await faturamentos.visivel(req, codigo))) return res.status(404).json({ message: 'Faturamento não encontrado.' });
		const doc = await roteador.documento(codigo);
		if (!doc) return res.status(404).json({ message: 'Faturamento não encontrado.' });
		return res.json(doc);
	} catch (e) {
		console.error('Erro em GET /sysnf/faturamento:', e && e.message);
		return res.status(500).json({ message: 'Não foi possível consultar a situação fiscal do faturamento.' });
	}
};
