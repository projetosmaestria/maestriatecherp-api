const Op = require('sequelize').Op;
const Modelo_Veiculo = require('../../models/geral/modelo_veic');
const Marca_Veiculo = require('../../models/geral/marca_veic');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
    try {
        // Configuração inicial (offset, limit, ordenação)
        const offset = typeof req.query.offset === 'undefined' ? 0 : parseInt(req.query.offset);
        const limit = typeof req.query.limit === 'undefined' ? 100 : parseInt(req.query.limit);

        let campo = "codigo";
        let ordem = "desc";
        
        if (typeof req.query.ordem !== 'undefined') {
            const req_ordem = JSON.parse(req.query.ordem);
            if (req_ordem[0].campo) campo = req_ordem[0].campo;
            if (req_ordem[0].ordem) ordem = req_ordem[0].ordem;
        }

        // Construção do WHERE para Modelo_Veiculo
        const where = [];
        if (typeof req.query.texto !== 'undefined' && req.query.texto !== '') {
            where.push({
                [Op.or]: [
                    { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` } },
                    { descricao: { [Op.like]: `%${req.query.texto}%` } }
                ]
            });
        }

        if (typeof req.query.ativo !== 'undefined' && req.query.ativo !== '') {
            where.push({ ativo: req.query.ativo });
        }

        // Busca os modelos de veículo
        const modelos = limit === -1
            ? await Modelo_Veiculo.findAll({ where: where, order: [[campo, ordem]] })
            : await Modelo_Veiculo.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

        // Coleta os códigos de marcas únicos dos modelos
        const codigosMarcas = [...new Set(modelos.map(m => m.marca).filter(codigo => codigo))];

        // Busca as marcas correspondentes na tabela Marca_Veiculo
        const marcas = await Marca_Veiculo.findAll({
            where: { codigo: { [Op.in]: codigosMarcas } }
        });

        // Cria um mapa de marcas para acesso rápido
        const mapaMarcas = new Map(marcas.map(marca => [marca.codigo, marca]));

        // Adiciona as informações da marca a cada modelo
        const modelosComMarcas = modelos.map(modelo => ({
            ...modelo.get({ plain: true }),
            marca: modelo.marca ? mapaMarcas.get(modelo.marca)?.get({ plain: true }) || null : null
        }));

        const total = await Modelo_Veiculo.count({ where });
        
        res.json({
            success: true,
            total: total,
            data: modelosComMarcas
        });

    } catch (error) {
        console.error("Erro ao buscar modelos de veículo:", error);
        res.status(500).json({
            success: false,
            error: "Erro interno no servidor",
            message: error.message
        });
    }
}

module.exports.read = async function (req, res) {
    try {
        const modelo_veiculo = await Modelo_Veiculo.findOne({ 
            where: { codigo: helper.verificarDecodificarPk(req.params.id) } 
        });

        if (!modelo_veiculo) {
            return res.status(404).json({ message: "Modelo de Veículo não encontrado." });
        }

        let marca = null;
        if (modelo_veiculo.marca) {
            marca = await Marca_Veiculo.findOne({ 
                where: { codigo: modelo_veiculo.marca } 
            });
        }

        const modelo = {
            ...modelo_veiculo.dataValues,
            marca: marca ? marca.dataValues : null,
        };

        res.json(modelo);
    } catch (error) {
        console.error("Erro ao buscar modelo:", error);
        res.status(500).json({ error: "Erro interno no servidor" });
    }
}

module.exports.create = async function (req, res) {
	const modelo = await Modelo_Veiculo.create(req.body);
	res.json(modelo);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await Modelo_Veiculo.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Modelo de Veículo ${id} n�o encontrada.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Modelo de Veículo ${id} atualizada.`
				});
			} else {
				res.send({
					message: `Modelo de Veículo ${id} n�o foi encontrada ou algum dado n�o p�de ser alterada!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualiza��o da Modelo de veículo " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await Modelo.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Modelo(s) de Veículo ${id} removida(s).`
				});
			} else {
				res.send({
					message: `Modelo(s) de Veículo ${id} n�o encontrada(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remo��o da(s) Modelo(s) de veículos " + id
			});
		});
}