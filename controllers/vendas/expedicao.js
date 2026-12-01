const ExpedicaoService = require('../../services/vendas/expedicao');
const helper = require('../../utils/helper.util');

// No controller
module.exports.index = async function(req, res) {
    try{
        
        let params = req.query;
        params.userId = req.userId;
        
        const result = await ExpedicaoService.list(params);
        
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

/*
 * POST /expedicao/nf/:id — marca a nota como entregue. Desde a decisão 16 do OCOREN (docs/ocoren/decisoes.md) não tem
 * lógica própria: usa a rotina única das ocorrências de entrega (permissão 486.01, empresa liberada, data só se vazia,
 * histórico do rastreio, pendências das integrações, auditoria e avisos).
 */
module.exports.nf_entregue = (req, res) => require('./ocorrencia_entrega').marcarEntregue(req, res)