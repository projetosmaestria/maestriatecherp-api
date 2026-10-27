const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const Veiculos = require('../../models/geral/veiculos');
const helper = require('../../utils/helper.util');
const Cliente = require('../../models/geral/cliente');
const Marca_Veiculo = require('../../models/geral/marca_veic');
const Modelo_Veiculo = require('../../models/geral/modelo_veic');
const Fornecedor = require('../../models/compra/fornecedor');
const Dispositivo = require('../../models/geral/device');

module.exports.index = async function (req, res) {
    try {
        let offset = req.query.offset ? parseInt(req.query.offset) : 0;
        let limit = req.query.limit ? parseInt(req.query.limit) : 100;

        let campo = "codigo";
        let ordem = "desc";

        if (req.query.ordem) {
            let req_ordem = JSON.parse(req.query.ordem);
            if (req_ordem[0]?.campo) campo = req_ordem[0].campo;
            if (req_ordem[0]?.ordem) ordem = req_ordem[0].ordem;
        }

        let where = [];

        if (req.query.texto) {
            // cad_veic não tem descrição: busca pelo código, placa (com ou sem hífen) e frota
            const placa = String(req.query.texto).replace(/[^a-z0-9]/gi, '');
            where.push({
                [Op.or]: [
                    { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` } },
                    Sequelize.where(Sequelize.fn('REPLACE', Sequelize.col('PLACA'), '-', ''), { [Op.like]: `%${placa}%` }),
                    { frota: { [Op.like]: `%${req.query.texto}%` } }
                ]
            });
        }

        if (req.query.cliente) {
            where.push({ [Op.and]: { cliente: req.query.cliente } });
        }

        if (req.query.data_inicial || req.query.data_final) {
            if (req.query.data_inicial) {
                where.push({ [Op.and]: { data_cadastro: { [Op.gte]: req.query.data_inicial } } });
            }
            if (req.query.data_final) {
                where.push({ [Op.and]: { data_cadastro: { [Op.lte]: req.query.data_final } } });
            }
        }

        let veiculos = limit === -1
            ? await Veiculos.findAll({ where, order: [[campo, ordem]] })
            : await Veiculos.findAll({ where, offset, limit, order: [[campo, ordem]] });

        if (veiculos.length > 0) {
            for (let i = 0; i < veiculos.length; i++) {
                if (veiculos[i].cliente) {
                    let cliente = await Cliente.findOne({ where: { codigo: veiculos[i].cliente } });
                    if (cliente) {
                        veiculos[i].dataValues.cliente = cliente.dataValues;
                    }
                }
				if (veiculos[i].marca) {
                    let marca = await Marca_Veiculo.findOne({ where: { codigo: veiculos[i].marca } });
                    if (marca) {
                        veiculos[i].dataValues.marca = marca.dataValues;
                    }
                }
				if (veiculos[i].modelo) {
                    let modelo = await Modelo_Veiculo.findOne({ where: { codigo: veiculos[i].modelo } });
                    if (modelo) {
                        veiculos[i].dataValues.modelo = modelo.dataValues;
                    }
                }
				if (veiculos[i].transportadora) {
                    let transportadora = await Fornecedor.findOne({ where: { codigo: veiculos[i].transportadora } });
                    if (transportadora) {
                        veiculos[i].dataValues.transortadora = transportadora.dataValues;
                    }
                }
            }
        }

        const veiculos_count = await Veiculos.count({ where });

        res.json({ total: veiculos_count, data: veiculos });
    } catch (error) {
        console.error("Erro ao buscar veículos:", error);
        res.status(500).json({ error: "Erro interno no servidor" });
    }
};


module.exports.read = async function (req, res) {
    try {
        const veiculo = await Veiculos.findOne({ 
            where: { codigo: helper.verificarDecodificarPk(req.params.id) } 
        });

        if (!veiculo) {
            return res.status(404).json({ message: "Veículo não encontrado." });
        }

        // Buscar informações adicionais
        let cliente = null;
        if (veiculo.cliente) {
            cliente = await Cliente.findOne({ where: { codigo: veiculo.cliente } });
        }

        let marca = null;
        if (veiculo.marca) {
            marca = await Marca_Veiculo.findOne({ where: { codigo: veiculo.marca } });
        }

        let modelo = null;
        if (veiculo.modelo) {
            modelo = await Modelo_Veiculo.findOne({ where: { codigo: veiculo.modelo } });
        }

        let transportadora = null;
        if (veiculo.transportadora) {
            transportadora = await Fornecedor.findOne({ where: { codigo: veiculo.transportadora } });
        }

        let dispositivo = null;
        if (veiculo.device_id) {
            dispositivo = await Dispositivo.findOne({ where: { id: veiculo.device_id } });
        }

        // Adiciona as informações adicionais ao objeto do veículo
        const veiculoCompleto = {
            ...veiculo.dataValues,
            cliente: cliente ? cliente.dataValues : null,
            marca: marca ? marca.dataValues : null,
            modelo: modelo ? modelo.dataValues : null,
            transportadora: transportadora ? transportadora.dataValues : null,
            dispositivo: dispositivo ? dispositivo.dataValues : null
        };

        res.json(veiculoCompleto);
    } catch (error) {
        console.error("Erro ao buscar veículo:", error);
        res.status(500).json({ error: "Erro interno no servidor" });
    }
};

module.exports.create = async function (req, res) {
	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const veiculos = await Veiculos.create(req.body);
	res.json(veiculos);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await Veiculos.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Veiculos ${id} n�o encontrada.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Veiculos ${id} atualizada.`
				});
			} else {
				res.send({
					message: `Veiculos ${id} n�o foi encontrada ou algum dado n�o p�de ser alterada!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualiza��o da Veiculos " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await Veiculos.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Veiculos(s) ${id} removida(s).`
				});
			} else {
				res.send({
					message: `Veiculos(s) ${id} n�o encontrada(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remo��o da(s) Veiculos(s) " + id
			});
		});
}