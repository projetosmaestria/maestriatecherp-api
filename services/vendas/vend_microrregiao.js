const Op = require('sequelize').Op;
const helper = require('../../utils/helper.util');
const VendMicrorregiao = require('../../models/vendas/vend_microrregiao');
const VendMicrorregiaoCidade = require('../../models/vendas/vend_microrregiao_cidade');
const Colaborador = require('../../models/vendas/colaborador');

async function Cidades(microrregiao) {
	let cidades = await VendMicrorregiaoCidade.findAll({ where: { vend_microrregiao_id: microrregiao.codigo }})
	console.log(cidades)
	// remove cidades antigas
	if (cidades)
	{
		for(let x = 0; x < cidades.length; x++)
		{
			let cidade = cidades[x].dataValues
			let encontrou = false
			for(let y = 0; y < microrregiao.cidades.length; y++)
			{
				let cidade_forn = microrregiao.cidades[y]

				if( cidade.ibge == cidade_forn.ibge )
				{
					encontrou = true
					break;
				}
			}

			if(!encontrou)
				await VendMicrorregiaoCidade.destroy({ where: { id: cidade.id } })
			
		}
	}
	
	// insere novas
	if(microrregiao.cidades)
		for(let i = 0; i < microrregiao.cidades.length; i++)
		{
			let cidade_forn = microrregiao.cidades[i]
			cidade_forn.vend_microrregiao_id = microrregiao.codigo
			
			if(! await VendMicrorregiaoCidade.findOne({ where: {
				vend_microrregiao_id: cidade_forn.vend_microrregiao_id,
				ibge: cidade_forn.ibge
			}}))
			{
				await VendMicrorregiaoCidade.create(cidade_forn)
			}
		}
}

module.exports.list = async function(params) {
	var where = [];
	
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
		
        microrregioes[i].cidades = await VendMicrorregiaoCidade.findAll({ where: { vend_microrregiao_id: microrregioes[i].codigo }})
    }
	
	return {total, data: microrregioes}
}

module.exports.details = async function(params) {
	let microrregiao = await VendMicrorregiao.findOne({ where: { codigo: params.codigo }});
    
    if (microrregiao)
    {
        microrregiao = microrregiao.dataValues
        microrregiao.vendedor = await Colaborador.findOne({ where: { codigo: microrregiao.vendedor_id }})
		microrregiao.cidades = await VendMicrorregiaoCidade.findAll({ where: { vend_microrregiao_id: microrregiao.codigo }})
    }
	
    return microrregiao
}

module.exports.create = async function(microrregiao) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		microrregiao.data_cadastro = data

		const microrregiaoSalvo = await VendMicrorregiao.create(microrregiao)
		microrregiao.codigo = microrregiaoSalvo.codigo

		await Cidades(microrregiao)

        return await this.details(microrregiaoSalvo);
    }catch(erro){
        throw erro
    }
}

module.exports.update = async function(microrregiao) {
	// try{
		const foundItem = await VendMicrorregiao.findOne({ where: { codigo: microrregiao.codigo } });
		
		if (!foundItem) {
			throw `Microrregião ${id} não encontrada.`
		}

		delete microrregiao.data_cadastro
		
		await Cidades(microrregiao)
		
		return await foundItem.update(microrregiao)
			.then(async result => {
				return await result.dataValues;
			})
			.catch(err => {
				throw err
			});
	// }catch(erro){
	// 	throw erro
	// }
}

module.exports.delete = async function(ids) {
	try{
		let cidades = await VendMicrorregiaoCidade.findOne({ where: { vend_microrregiao_id: microrregiao.codigo }})
		await cidades.map(c=>{
			VendMicrorregiaoCidade.destroy(c.dataValues.id)
		})

	    await VendMicrorregiao.destroy({ where: { codigo: { [Op.in]: ids } }})
	}catch(erro){
		throw erro
	}
}