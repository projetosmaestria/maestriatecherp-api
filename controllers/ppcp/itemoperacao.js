const Op = require('sequelize').Op;
const ItemOperacao = require('../../models/ppcp/itemoperacao');
const helper = require('../../utils/helper.util');
const roteiro = require('./roteiro');

/*
 * Etapas do roteiro de produção (itemoperacao) acessadas uma a uma. O cadastro da web grava as etapas junto com o
 * roteiro (PUT /operacoes/:id); estas rotas ficam para integrações e passam pelas mesmas validações (422) e pelo
 * log do roteiro (controllers/ppcp/roteiro.js). Permissões nas rotas: 1007.02 / .03 / .04.
 */

module.exports.index = async function (req, res) {
	try {
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const limit = req.query.limit === undefined ? 100 : parseInt(req.query.limit, 10);
		const where = [];
		if (req.query.texto) {
			const t = String(req.query.texto);
			where.push({ [Op.or]: [{ descricao: { [Op.like]: `%${t}%` } }, ...(/^\d+$/.test(t) ? [{ codigo: Number(helper.verificarDecodificarPk(t)) }] : [])] });
		}
		if (req.query.operacao) where.push({ operacao: Number(helper.verificarDecodificarPk(req.query.operacao)) || 0 });
		// Ordem de execução do roteiro (SEQUENCIA), como o desktop
		const condicao = { where: { [Op.and]: where }, order: [[require('sequelize').literal('SEQUENCIA'), 'ASC'], ['codigo', 'ASC']] };
		if (limit > 0) Object.assign(condicao, { offset, limit });
		res.json({ data: await ItemOperacao.findAll(condicao) });
	} catch (erro) {
		console.error('Etapas de roteiro:', erro);
		res.status(500).json({ message: 'Erro ao consultar as etapas do roteiro.' });
	}
};

module.exports.read = async function (req, res) {
	try {
		const item = await ItemOperacao.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
		if (!item) return res.status(404).json({ message: 'Etapa de roteiro não encontrada.' });
		res.json(item);
	} catch (erro) {
		console.error('Etapa de roteiro:', erro);
		res.status(500).json({ message: 'Erro ao consultar a etapa do roteiro.' });
	}
};

module.exports.create = (req, res) => roteiro.gravarEtapaAvulsa(req, res, 'incluir');
module.exports.update = (req, res) => roteiro.gravarEtapaAvulsa(req, res, 'alterar');
module.exports.delete = (req, res) => roteiro.gravarEtapaAvulsa(req, res, 'excluir');
