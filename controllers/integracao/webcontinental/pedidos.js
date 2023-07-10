const fetch = require('node-fetch');
//const Integracao = require("../../../models/integracao/webcontinental/integracao")

module.exports.index = async (req,res)=>{
    //const integracao = await Integracao.findOne({where: {id: req.body.id, ativo}})
    //const url = "https://"+integracao.url+"pedido?token="+integracao.token+"&referencia="+integracao.referencia
    const url = "https://portal-hlgnew.hubba.pro/infoar-api/api/integracoes/pedido?token=Ot9wU8PXB1ZK&referencia=5551588000149"
    
    try {
        const response = await fetch(url)
        const json = await response.json()

        console.log(json.url);
        console.log(json.explanation);
    } catch (error) {
        console.log(error);
    }
    
}

module.exports.status = (req,res)=>{}
module.exports.addNfe = (req,res)=>{}
module.exports.addRastreamento = (req,res)=>{}
module.exports.addStatusEntregue = (req,res)=>{}