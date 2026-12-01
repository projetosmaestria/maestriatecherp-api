const Op = require('sequelize').Op;
const Device = require('../../models/geral/device');
const helper = require('../../utils/helper.util');
const Cliente = require('../../models/geral/cliente');
const Dispositivo_model = require('../../models/geral/dispositivo_model');

module.exports.index = async function (req, res) {
	if (typeof req.query.offset === 'undefined') {
		var offset = 0;
	} else {
		var offset = parseInt(req.query.offset);
	}
	if (typeof req.query.limit === 'undefined') {
		var limit = 100;
	} else {
		var limit = parseInt(req.query.limit);
	}

	var campo = "id";
	var ordem = "desc";
	if (typeof req.query.ordem !== 'undefined') {
		var req_ordem = JSON.parse(req.query.ordem);
		if (typeof req_ordem[0].campo !== 'undefined') {
			campo = req_ordem[0].campo;
		}
		if (typeof req_ordem[0].ordem !== 'undefined') {
			var ordem = req_ordem[0].ordem;
		}
	}

	var where = [];
	if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
		where.push({ [Op.or]: { id: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, descricao: { [Op.like]: `%${req.query.texto}%` } } });
	}
	if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
		if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } } });
		}
		if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } } });
		}
	}

	let device = null;
	if (limit == -1)
		device = await Device.findAll({ where: where, order: [[campo, ordem]] });
	else
		device = await Device.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const device_count = await Device.count({ where });
	res.json({ "total": device_count, "data": device });
}

module.exports.read = async function (req, res) {
    try {
        const device = await Device.findOne({ 
            where: { id: helper.verificarDecodificarPk(req.params.id) },
            raw: true
        });

        if (!device) {
            return res.status(404).json({ error: 'Dispositivo não encontrado' });
        }

        if (device.cliente_id) {
            const cliente = await Cliente.findOne({ 
                where: { codigo: device.cliente_id },
                raw: true
            });
            
            device.cliente = cliente || null;
        } else {
            device.cliente = null;
        }

		if (device.modelo_id){
			const modelo_disp = await Dispositivo_model.findOne({
				where: { id: device.modelo_id},
				raw: true
			});

			device.modelo_disp = modelo_disp || null;
		} else {
            device.modelo_disp = null;
        }

        res.json(device);
    } catch (error) {
        console.error('Erro ao buscar dispositivo:', error);
        res.status(500).json({ error: 'Erro interno do servidor' });
    }
}

module.exports.create = async function (req, res) {
	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const device = await Device.create(req.body);
	
	res.json(device);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await Device.findOne({ where: { id: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Device ${id} n�o encontrado.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Device ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Device ${id} n�o foi encontrado ou algum dado n�o p�de ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualiza��o da device " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await Device.destroy({ where: { id: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Device(s) ${id} removido(s).`
				});
			} else {
				res.send({
					message: `Device(s) ${id} n�o encontrado(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remo��o da(s) device(s) " + id
			});
		});
}