const Op = require('sequelize').Op;
const Motorista = require('../../models/geral/motorista');
const Motorista_Veiculo = require('../../models/geral/motorista_veiculo');
const Veiculos = require('../../models/geral/veiculos');
const Marca_Veiculo = require('../../models/geral/marca_veic');
const Modelo_Veiculo = require('../../models/geral/modelo_veic');
const helper = require('../../utils/helper.util');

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

    var campo = "codigo";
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
        where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, descricao: { [Op.like]: `%${req.query.texto}%` } } });
    }
    if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
        if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
            where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } } });
        }
        if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
            where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } } });
        }
    }
    if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
        where.push({ ativo: `${req.query.ativo}` });
    }

    let motorista = null;
    if (limit == -1)
        motorista = await Motorista.findAll({ where: where, order: [[campo, ordem]] });
    else
        motorista = await Motorista.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

    const motorista_count = await Motorista.count({ where });
    res.json({ "total": motorista_count, "data": motorista });
}

module.exports.read = async function (req, res) {
    try {
        const motoristaId = helper.verificarDecodificarPk(req.params.id);
        
        const motorista = await Motorista.findOne({ 
            where: { id: motoristaId }
        });

        if (!motorista) {
            return res.status(404).json({ message: 'Motorista não encontrado' });
        }

        // Busca os IDs dos veículos associados
        const associacoes = await Motorista_Veiculo.findAll({
            where: { motorista_id: motoristaId },
            attributes: ['veiculo_id'],
            raw: true
        });

        const veiculoIds = associacoes.map(a => a.veiculo_id);

        // Busca os veículos
        const veiculos = await Veiculos.findAll({
            where: { codigo: { [Op.in]: veiculoIds } }
        });

        // Para cada veículo, busca modelo e marca separadamente
        const veiculosCompletos = await Promise.all(veiculos.map(async (veiculo) => {
            const modelo = await Modelo_Veiculo.findOne({
                where: { codigo: veiculo.modelo },
                attributes: ['codigo', 'descricao']
            });

            const marca = await Marca_Veiculo.findOne({
                where: { codigo: veiculo.marca },
                attributes: ['codigo', 'descricao']
            });

            return {
                ...veiculo.toJSON(),
                modelo: {
                    codigo: modelo?.codigo || veiculo.modelo,
                    descricao: modelo?.descricao || 'Modelo não encontrado'
                },
                marca: {
                    codigo: marca?.codigo || veiculo.marca,
                    descricao: marca?.descricao || 'Marca não encontrada'
                }
            };
        }));

        // Monta a resposta final
        const response = {
            ...motorista.toJSON(),
            veiculos: veiculosCompletos
        };

        res.json(response);
    } catch (error) {
        console.error('Erro detalhado:', error);
        res.status(500).json({ 
            message: "Erro ao buscar motorista e veículos",
            error: error.message,
            stack: error.stack
        });
    }
}

module.exports.create = async function (req, res) {
    try {
        let data_cadastro = new Date();
        req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
        
        const motorista = await Motorista.create(req.body);
        
        if (req.body.veiculos && req.body.veiculos.length > 0) {
            const associacoes = req.body.veiculos.map(veiculoId => ({
                motorista_id: motorista.id,
                veiculo_id: veiculoId
            }));
            
            await Motorista_Veiculo.bulkCreate(associacoes);
        }

        res.json(motorista);
    } catch (error) {
        res.status(500).json({ message: "Erro ao criar motorista: " + error.message });
    }
}

module.exports.update = async function (req, res) {
    const id = req.params.id;
    const { veiculos, ...motoristaData } = req.body;

    try {
        const foundItem = await Motorista.findOne({ where: { id: helper.verificarDecodificarPk(id) } });
        if (!foundItem) {
            return res.status(404).send({
                message: `Motorista ${id} não encontrado.`
            });
        }

        // Atualiza os dados básicos do motorista
        await foundItem.update(motoristaData);

        // Gerenciamento dos veículos vinculados
        if (veiculos) {
            // Obter veículos atualmente vinculados
            const vinculosAtuais = await Motorista_Veiculo.findAll({
                where: { motorista_id: foundItem.id }
            });

            const veiculosAtuais = vinculosAtuais.map(v => v.veiculo_id);
            const veiculosNovos = veiculos.map(v => parseInt(v));

            // Determinar quais adicionar e quais remover
            const veiculosParaAdicionar = veiculosNovos.filter(id => !veiculosAtuais.includes(id));
            const veiculosParaRemover = veiculosAtuais.filter(id => !veiculosNovos.includes(id));

            // Remover os que não estão mais na lista
            if (veiculosParaRemover.length > 0) {
                await Motorista_Veiculo.destroy({
                    where: {
                        motorista_id: foundItem.id,
                        veiculo_id: veiculosParaRemover
                    }
                });
            }

            // Adicionar os novos
            if (veiculosParaAdicionar.length > 0) {
                const novosVinculos = veiculosParaAdicionar.map(veiculoId => ({
                    motorista_id: foundItem.id,
                    veiculo_id: veiculoId
                }));

                await Motorista_Veiculo.bulkCreate(novosVinculos);
            }
        }

        res.send({
            message: `Motorista ${id} e seus veículos foram atualizados com sucesso.`,
            veiculosAdicionados: veiculosParaAdicionar?.length || 0,
            veiculosRemovidos: veiculosParaRemover?.length || 0
        });
    } catch (err) {
        console.error("Erro na atualização:", err);
        res.status(500).send({
            message: `Erro na atualização do motorista ${id}: ${err.message}`
        });
    }
}

module.exports.delete = async function (req, res) {
    console.log(req, res);
    const id = req.params.id;
    var list_ids = [];

    id.split(',').forEach(function (value) {
        list_ids.push(helper.verificarDecodificarPk(value));
    });

    await Motorista.destroy({ where: { id: { [Op.in]: list_ids } } })
        .then(num => {
            if (num > 0) {
                res.send({
                    message: `Motorista(s) de Veículo ${id} removido(s).`
                });
            } else {
                res.send({
                    message: `Motorista(s) de Veículo ${id} n�o encontrado(s)!`
                });
            }
        })
        .catch(err => {
            res.status(500).send({
                message: "Erro na remo��o da(s) motorista(s) " + id
            });
        });
}