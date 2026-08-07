const ProjetoService = require('../../services/geral/projeto');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
    try {
        let params = req.query
        
        // Ordena por id_projeto em ordem ascendente
        params.orderBy = 'id_projeto'
        params.orderDirection = 'asc'
        
        const projetos = await ProjetoService.list(params)
        
        res.json({ "total": projetos.total, "data": projetos.data })
    } catch(erro) {
        res.status(500).send({erro})
    }
}

module.exports.read = async function (req, res) {
	try{
		res.json(
			await ProjetoService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		);
	}catch(erro){
		res.status(500).send({erro})
	}
}
