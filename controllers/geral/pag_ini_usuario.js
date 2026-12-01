const PagIniUsuario = require('../../models/geral/pag_ini_usuario');

module.exports.index = async function(req, res) {
	try {
		const paginas = await PagIniUsuario.findAll({
            attributes: ['codigo', 'descricao'],
            order: [['descricao', 'ASC']]
        });
		res.json({ total: paginas.length, data: paginas });
	} catch (error) {
		res.status(500).json({ error: error.message });
	}
}
