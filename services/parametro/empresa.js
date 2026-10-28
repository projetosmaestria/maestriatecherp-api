const Op = require('sequelize').Op;
const Empresa = require('../../models/parametro/empresa');
const Colaborador = require('../../models/vendas/colaborador');
const UsuarioFilial = require('../../models/vendas/usuario_filial');
const ParametroCampos = require('../../models/parametro/parametro_web_campos')
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
	try{
		var where = [];
		where = helper.tratarBuscaTextoOuCodigo(params.texto, ['filial', 'razao_social', 'nome_fantasia', 'cnpj', 'cidade'], where, 'filial');
		if (typeof params.situacao !== 'undefined' && params.situacao != '') {
			where.push({ [Op.or]: {situacao: params.situacao} })
		}

		let where_empresas = helper.criaCondicaoLista(params, where);

		const usuario = await Colaborador.findOne({ where: { codigo: params.userId } });
		let supervisor = usuario ? (usuario.get('supervisor') || usuario.get('SUPERVISOR')) : 'N';
		
		if (supervisor == 'N') {
			where_empresas.include = { model: UsuarioFilial, as: 'usuario_filial', where: { id_usuario: params.userId } };
			where_empresas.order.unshift([{ model: UsuarioFilial, as: 'usuario_filial' }, 'prioridade', 'ASC']);
			where_empresas.subQuery = false;
		} else {
			where_empresas.include = { model: UsuarioFilial, as: 'usuario_filial', where: { id_usuario: params.userId }, required: false };
			where_empresas.subQuery = false;
		}

		let total = await Empresa.count({ where });
		let empresas = await Empresa.findAll(where_empresas);
		empresas.total = total;

		let lista_empresas = []
		if(params.token_api.permitir_todas_empresas == 'N'){
			for(let x = 0; x < empresas.length; x++){
				for(let i = 0; i < params.token_api.empresas.length; i++){
					if(empresas[x].codigo == params.token_api.empresas[i].empresa_id){
						lista_empresas.push(empresas[x])
					}
				}
			}
			lista_empresas.total = lista_empresas.length;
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
        let where_empresas = { where: { codigo: params.codigo } };

        if (params.userId) {
            const usuario = await Colaborador.findOne({ where: { codigo: params.userId } });
            let supervisor = usuario ? (usuario.get('supervisor') || usuario.get('SUPERVISOR')) : 'N';
            if (supervisor == 'N') {
                where_empresas.include = { model: UsuarioFilial, as: 'usuario_filial', where: { id_usuario: params.userId } };
            }
        }

        let empresa = await Empresa.findOne(where_empresas);

        if (empresa != null) {    
            empresa = empresa.dataValues;
            try {
                let campos = await ParametroCampos.findAll({ 
                    where: { id_empresa: empresa.codigo }, 
                    order: [['modulo', 'asc'], ['id', 'asc']]
                });

                const camposPadrao = [
                    { id_empresa: empresa.codigo, modulo: 'sales', campo: 'bloco_produtos', descricao: 'Bloco de Produtos', ativo: 'S' },
                    { id_empresa: empresa.codigo, modulo: 'sales', campo: 'bloco_servicos', descricao: 'Bloco de serviços', ativo: 'S' },
                    { id_empresa: empresa.codigo, modulo: 'sales', campo: 'centro_custo', descricao: 'Centro de custo', ativo: 'S' },
                    { id_empresa: empresa.codigo, modulo: 'sales', campo: 'complemento', descricao: 'Dados Complementares', ativo: 'S' },
                    { id_empresa: empresa.codigo, modulo: 'sales', campo: 'intermediador_marketplace', descricao: 'Marketplace Intermediador', ativo: 'S' },
                    { id_empresa: empresa.codigo, modulo: 'sales', campo: 'intermediador_pagamento', descricao: 'Intermediador de pagamentos', ativo: 'S' },
                    { id_empresa: empresa.codigo, modulo: 'sales', campo: 'serie', descricao: 'Séries', ativo: 'S' },
                    { id_empresa: empresa.codigo, modulo: 'sales', campo: 'tipo_pedido', descricao: 'Tipo de pedido', ativo: 'S' },
                    { id_empresa: empresa.codigo, modulo: 'sales', campo: 'solicitar_separacao', descricao: 'Solicitar Separação', ativo: 'N' }
                ];

                // Identifica se há campos padrões que ainda não foram criados para a empresa (seja nova ou antiga)
                const camposFaltantes = camposPadrao.filter(padrao => 
                    !campos.some(existente => existente.modulo === padrao.modulo && existente.campo === padrao.campo)
                );

                if (camposFaltantes.length > 0) {
                    await ParametroCampos.bulkCreate(camposFaltantes);
                    campos = await ParametroCampos.findAll({ 
                        where: { id_empresa: empresa.codigo }, 
                        order: [['modulo', 'asc'], ['id', 'asc']]
                    });
                }

                empresa.parametro_campos = campos;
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