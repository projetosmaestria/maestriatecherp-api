const Op = require('sequelize').Op;
const Departamento = require('../../models/geral/departamento');

module.exports.index = async function(req, res) {
	try {
		const departamentos = await Departamento.findAll({
            attributes: ['id', 'descricao'],
            order: [['descricao', 'ASC']]
        });
		res.json({ total: departamentos.length, data: departamentos });
	} catch (error) {
		res.status(500).json({ error: error.message });
	}
}
