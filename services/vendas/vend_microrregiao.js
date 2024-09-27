const Op = require('sequelize').Op;
const helper = require('../../utils/helper.util');
const VendMicrorregiao = require('../../models/vendas/vend_microrregiao');
const Colaborador = require('../../models/vendas/colaborador');

module.exports.list = async function(params) {
	var where = [];
	
	console.log(params.usuario.supervisor)

	if (typeof params.texto !== 'undefined' && params.texto != '') {
		let txt = params.texto
		
		if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
			where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
		}else{
			where = helper.buscaTexto(txt, ['descricao', 'cidade', 'uf', 'cep_inicial', 'cep_final'])
		}
	}
	
	if (params.usuario.supervisor != 'S')
		where.push({ [Op.and]: { vendedor_id: params.usuario.id }});

	let total = await VendMicrorregiao.count({ where: { ativo: 'S' } })
    let microrregioes = await VendMicrorregiao.findAll(helper.criaCondicaoLista(params, where));
    //let microrregioes = await VendMicrorregiao.findAll();

	for(let i = 0; i < microrregioes.length; i++)
    {
        microrregioes[i] = microrregioes[i].dataValues
        const vendedor = await Colaborador.findOne({ where: { codigo: microrregioes[i].vendedor_id }})
		if(vendedor) microrregioes[i].vendedor = vendedor.dataValues
    }

	return {total, data: microrregioes}
}

module.exports.details = async function(params) {
	let microrregiao = await VendMicrorregiao.findOne({ where: { codigo: params.codigo }});
    
    if (microrregiao)
    {
        microrregiao = microrregiao.dataValues
        microrregiao.vendedor = await Colaborador.findOne({ where: { codigo: microrregiao.vendedor_id }})
    }

    return microrregiao
}

module.exports.create = async function(microrregiao) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		microrregiao.data_cadastro = data

		const microrregiaoSalvo = await VendMicrorregiao.create(microrregiao)
		
        return await this.details(microrregiaoSalvo);
    }catch(erro){
        throw erro
    }
}

module.exports.update = async function(microrregiao) {
	try{
		const foundItem = await VendMicrorregiao.findOne({ where: { codigo: microrregiao.codigo } });
		
		if (!foundItem) {
			throw `Microrregião ${id} não encontrada.`
		}

		delete microrregiao.data_cadastro

		return await foundItem.update(microrregiao)
			.then(async result => {
				return await result.dataValues;
			})
			.catch(err => {
				throw err
			});
	}catch(erro){
		throw erro
	}
}

module.exports.delete = async function(ids) {
	try{
	    await VendMicrorregiao.destroy({ where: { codigo: { [Op.in]: ids } }})
	}catch(erro){
		throw erro
	}
}