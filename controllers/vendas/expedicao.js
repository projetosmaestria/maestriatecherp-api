const ExpedicaoService = require('../../services/vendas/expedicao');
const helper = require('../../utils/helper.util');

// No controller
module.exports.index = async function(req, res) {
    try{
        console.log('Parâmetros recebidos:', req.query); // Para debug
        
        let params = req.query;
        params.userId = req.userId;
        
        const result = await ExpedicaoService.list(params);
        
        console.log('Total de registros:', result.total); // Para debug
        
        res.json({ 
            "total": result.total, 
            "data": result.data 
        });
    } catch(erro) {
        console.error('Erro no controller de expedição:', erro);
        res.status(500).send({erro: erro.message});
    }
}

module.exports.read = async function(req, res) {
	try{
		const expedicao = await ExpedicaoService.details({ codigo: helper.verificarDecodificarPk(req.params.id), userId: req.userId})
		res.json(expedicao)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.nf_entregue = async (req, res) => {
	const expedicao = await ExpedicaoService.nf_entregue({ cod_nf: helper.verificarDecodificarPk(req.params.id), userId: req.userId })
	res.json(expedicao)
}