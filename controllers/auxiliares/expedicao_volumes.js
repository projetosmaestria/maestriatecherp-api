const { Op } = require('sequelize');
const ExpedicaoVol = require('../../models/auxiliares/expedicao_volumes');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
    try {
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

        // CORREÇÃO: Usar 'id' em vez de 'codigo' para ordenação padrão
        var campo = "id";
        var ordem = "desc";
        if (typeof req.query.ordem !== 'undefined') {
            var req_ordem = JSON.parse(req.query.ordem);
            if (typeof req_ordem[0].campo !== 'undefined') {
                campo = req_ordem[0].campo;
            }
            if (typeof req_ordem[0].ordem !== 'undefined') {
                ordem = req_ordem[0].ordem;
            }
        }

        var where = [];
        if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
            where.push({ 
                [Op.or]: { 
                    id: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, 
                    descricao: { [Op.like]: `%${req.query.texto}%` } 
                } 
            });
        }
        
        // CORREÇÃO: Adicionar filtro por expedicao_id
        if (typeof req.query.expedicao_id !== 'undefined' && req.query.expedicao_id != '') {
            where.push({ expedicao_id: req.query.expedicao_id });
        }
        
        // CORREÇÃO: Adicionar filtro por produto_id
        if (typeof req.query.produto_id !== 'undefined' && req.query.produto_id != '') {
            where.push({ produto_id: req.query.produto_id });
        }

        if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || 
            (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
            if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
                where.push({ data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } });
            }
            if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
                where.push({ data_cadastro: { [Op.lte]: `${req.query.data_final}` } });
            }
        }
        if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
            if (req.query.ativo == "S")
                req.query.ativo = -1;
            else if (req.query.ativo == "N")
                req.query.ativo = 0;
            where.push({ ativo: `${req.query.ativo}` });
        }

        let expedicao_volumes = null;
        if (limit == -1)
            expedicao_volumes = await ExpedicaoVol.findAll({ where: where, order: [[campo, ordem]] });
        else
            expedicao_volumes = await ExpedicaoVol.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

        const expedicao_volumes_count = await ExpedicaoVol.count({ where });
        res.json({ "total": expedicao_volumes_count, "data": expedicao_volumes });
    } catch (error) {
        console.error('Erro ao listar volumes:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Erro ao listar volumes da expedição',
            error: error.message 
        });
    }
}

module.exports.read = async function(req, res) {
    try {
        const expedicao_volumes = await ExpedicaoVol.findOne({ where: { id: helper.verificarDecodificarPk(req.params.id) }});
        if (expedicao_volumes) {
            res.json(expedicao_volumes);
        } else {
            res.status(404).json({ 
                success: false, 
                message: `Volume da Expedição ${req.params.id} não encontrado.` 
            });
        }
    } catch (error) {
        console.error('Erro ao buscar volume:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Erro ao buscar volume da expedição',
            error: error.message 
        });
    }
}

module.exports.create = async function(req, res) {
    try {
        let data_cadastro = new Date();
        req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
        
        // Verificar se já existe um registro para esta expedição e produto
        const existeRegistro = await ExpedicaoVol.findOne({ 
            where: { 
                expedicao_id: req.body.expedicao_id,
                produto_id: req.body.produto_id
            } 
        });
        
        if (existeRegistro) {
            // Se já existe, atualiza em vez de criar
            await existeRegistro.update({ quantidade_separada: req.body.quantidade_separada });
            res.json({ 
                success: true, 
                message: 'Volume da Expedição atualizado com sucesso.',
                data: existeRegistro,
                updated: true
            });
        } else {
            // Se não existe, cria novo
            const expedicao_volumes = await ExpedicaoVol.create(req.body);
            res.json({ 
                success: true, 
                message: 'Volume da Expedição criado com sucesso.',
                data: expedicao_volumes,
                created: true
            });
        }
    } catch (error) {
        console.error('Erro ao criar volume:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Erro ao criar volume da expedição',
            error: error.message 
        });
    }
}

module.exports.update = async function(req, res) {
    try {
        const id = req.params.id;
        console.log('ID recebido para update:', id);
        console.log('Body recebido:', req.body);

        const foundItem = await ExpedicaoVol.findOne({ where: { id: helper.verificarDecodificarPk(id) } });
        if (!foundItem) {
            return res.status(404).json({
                success: false,
                message: `Volume da Expedição ${id} não encontrado.`
            });
        }
        
        await foundItem.update(req.body);
        
        // Buscar o item atualizado para retornar
        const updatedItem = await ExpedicaoVol.findOne({ where: { id: helper.verificarDecodificarPk(id) } });
        
        res.json({
            success: true,
            message: `Volume da Expedição ${id} atualizado com sucesso.`,
            data: updatedItem
        });
    } catch (error) {
        console.error('Erro ao atualizar volume:', error);
        res.status(500).json({
            success: false,
            message: "Erro na atualização do Volume da Expedição",
            error: error.message
        });
    }
};

module.exports.delete = async function(req, res) {
    try {
        const id = req.params.id;
        var list_ids = [];
        id.split(',').forEach(function (value) {
            list_ids.push(helper.verificarDecodificarPk(value));
        });
        
        await ExpedicaoVol.destroy({ where: { id: { [Op.in]: list_ids } } })
            .then(num => {
                if (num > 0) {
                    res.json({
                        success: true,
                        message: `Volume da Expedição removido com sucesso.`
                    });
                } else {
                    res.status(404).json({
                        success: false,
                        message: `Volume da Expedição não encontrado(s)!`
                    });
                }
            })
            .catch(err => {
                res.status(500).json({
                    success: false,
                    message: "Erro na remoção do Volume da Expedição",
                    error: err.message
                });
            });
    } catch (error) {
        console.error('Erro ao remover volume:', error);
        res.status(500).json({
            success: false,
            message: 'Erro ao remover volume da expedição',
            error: error.message
        });
    }
}

// NOVA FUNÇÃO: Buscar volumes por expedição
module.exports.getByExpedicao = async function(req, res) {
    try {
        const expedicaoId = req.params.expedicao_id;
        
        const volumes = await ExpedicaoVol.findAll({ 
            where: { expedicao_id: expedicaoId },
            order: [['id', 'DESC']]
        });
        
        res.json({ 
            success: true, 
            data: volumes 
        });
    } catch (error) {
        console.error('Erro ao buscar volumes por expedição:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Erro ao buscar volumes da expedição',
            error: error.message 
        });
    }
}

// NOVA FUNÇÃO: Buscar volume por expedição e produto
module.exports.getByExpedicaoAndProduto = async function(req, res) {
    try {
        const expedicaoId = req.params.expedicao_id;
        const produtoId = req.params.produto_id;
        
        const volume = await ExpedicaoVol.findOne({ 
            where: { 
                expedicao_id: expedicaoId,
                produto_id: produtoId
            }
        });
        
        if (volume) {
            res.json({ 
                success: true, 
                data: volume 
            });
        } else {
            res.json({ 
                success: true, 
                data: null,
                message: 'Nenhum volume encontrado para este produto'
            });
        }
    } catch (error) {
        console.error('Erro ao buscar volume por expedição e produto:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Erro ao buscar volume da expedição',
            error: error.message 
        });
    }
}