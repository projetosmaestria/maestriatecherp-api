const Op = require('sequelize').Op;
const Departamento = require('../../models/geral/departamento');

module.exports.index = async function(req, res) {
	try {
        let whereClause = {};
        if (req.query.ativo) {
            whereClause.ativo = req.query.ativo;
        }

		const departamentos = await Departamento.findAll({
            attributes: ['id', 'descricao', 'ativo'],
            where: whereClause,
            order: [['descricao', 'ASC']]
        });
		res.json({ total: departamentos.length, data: departamentos });
	} catch (error) {
		res.status(500).json({ error: error.message });
	}
}
