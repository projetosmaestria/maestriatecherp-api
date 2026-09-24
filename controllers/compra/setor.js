const SetorService = require('../../services/compras/setor');
const Empresa = require('../../models/parametro/empresa');
const Setor = require('../../models/compra/setor');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		params.userId = req.userId
		
		const setores = await SetorService.list(params)
		for(let i = 0; i < setores.length; i++){
			if (setores[i].filial) {
				let filial = await Empresa.findOne({ where: { codigo: setores[i].filial} });
				if (filial) {
					setores[i].dataValues.filial = filial.dataValues;
				}
			}

			setores[i].codigo = helper.verificarCodificarPk(setores[i].codigo);
		}
		res.json({ "total": typeof setores.total !== 'undefined' ? setores.total : setores.length, "data": setores })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function(req, res) {
	try{
		
		const setor = await Setor.findOne({ 
            where: { codigo: helper.verificarDecodificarPk(req.params.id) } 
        });

        if (!setor) {
            return res.status(404).json({ message: "Setor não encontrado." });
        }

		let filial = null
        if (setor.filial) {
            filial = await Empresa.findOne({ where: { codigo: setor.filial } });
        }
		
		const setorCompleto = {
            ...setor.dataValues,
            filial: filial ? filial.dataValues : null,
        };


		res.json(setorCompleto);
	}catch(erro){
		console.log(erro)
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const setor = await SetorService.create(req.body);
		res.json(setor);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let setor = await SetorService.update(pReq)
		
		setor.codigo = helper.verificarCodificarPk(setor.codigo)
		
		res.json(setor);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	const list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try{
		const setor = await SetorService.delete(list_ids);
		res.json(setor);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}