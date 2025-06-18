const Op = require('sequelize').Op;
const Empresa = require('../../models/parametro/empresa');
const Colaborador = require('../../models/vendas/colaborador');
const UsuarioFilial = require('../../models/vendas/usuario_filial');
const ParametroCampos = require('../../models/parametro/parametro_web_campos')
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
	try{
		var where = [];
		if (typeof params.texto !== 'undefined' && params.texto != '') {
			let txt = params.texto
			if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
				where.push({ [Op.and]: { filial: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
			}else{
				where = helper.buscaTexto(txt, ['razao_social', 'nome_fantasia'])
			}
			//where.push({ [Op.or]: { 'FILIAL': { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, razao_social: { [Op.like]: `%${params.texto}%` }, nome_fantasia: { [Op.like]: `%${params.texto}%` } } });
		}
		if (typeof params.situacao !== 'undefined' && params.situacao != '') {
			where.push({ [Op.or]: {situacao: params.situacao} })
		}

		let where_empresas = helper.criaCondicaoLista(params, where);

		const usuario = await Colaborador.findOne({ where: { codigo: params.userId } });
		if (usuario.supervisor == 'N')
			where_empresas.include = { model: UsuarioFilial, as: 'usuario_filial', where: { id_usuario: params.userId } };

		let empresas = await Empresa.findAll(where_empresas);

		let lista_empresas = []
		if(params.token_api.permitir_todas_empresas == 'N'){
			for(let x = 0; x < empresas; x++){
				for(let i = 0; i < params.token_api.empresas; i++){
					if(empresas[x].codigo == params.token_api.empresas[i].empresa_id){
						lista_empresas.push(empresas[x])
					}
				}
			}
			return lista_empresas
		} else {
			return empresas
		}
	}catch(error){
		throw error
	}
}

module.exports.details = async function(params) {
    try {
        let empresa = await Empresa.findOne({ where: { codigo: params.codigo }});

        if (empresa != null) {    
            empresa = empresa.dataValues;
            try {
                empresa.parametro_campos = await ParametroCampos.findAll({ 
                    where: { id_empresa: empresa.codigo }, 
                    order: [['modulo', 'asc'], ['id', 'asc']]
                });
            } catch (err) {
                throw err;
            }

            if (params.token_api && params.token_api.permitir_todas_empresas == 'N' && Array.isArray(params.token_api.empresas)) {
                for (let i = 0; i < params.token_api.empresas.length; i++) {
                    if (empresa.codigo == params.token_api.empresas[i].empresa_id) {
                        return empresa;
                    }
                }
            }
        }

        return empresa;
    } catch (erro) {
        throw erro;
    }
}

module.exports.create = async function(empresa) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		empresa.data_cadastro = data

		const empresaSalvo = await Empresa.create(empresa)
		return await this.details(empresaSalvo);
		
	}catch(erro){
		console.log(erro);
		throw erro
	}
}

module.exports.update = async function(empresa) {
	try{
		const foundItem = await Empresa.findOne({ where: { codigo: empresa.codigo } });
		
		if (!foundItem) {
			throw `Empresa ${id} não encontrada.`
		}

		delete empresa.data_cadastro

		return await foundItem.update(empresa)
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
	    await Empresa.destroy({ where: { codigo: { [Op.in]: ids } }})
            .then(result => {
                return result
            })
            .catch(err => {
                throw err
            })
	}catch(erro){
		throw erro
	}
}