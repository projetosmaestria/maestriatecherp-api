const EnderecamentoArea = require('../../models/enderecamento/enderecamento_area');

module.exports.list = async params => {
    try {
        const { Op } = require('sequelize');
        let where = {};
        let options = {};

        if (params.offset) options.offset = parseInt(params.offset);
        if (params.limit) options.limit = parseInt(params.limit);

        if (params.codigo) where.codigo = params.codigo;
        if (params.descricao) where.descricao = { [Op.like]: `%${params.descricao}%` };
        if (params.texto) where.descricao = { [Op.like]: `%${params.texto}%` };

        options.where = where;
        options.order = [['descricao', 'ASC']];

        return await EnderecamentoArea.findAll(options);
    } catch (error) {
        console.error('Erro ao listar áreas de endereçamento:', error);
        throw error;
    }
};

module.exports.getById = async id => {
    try {
        return await EnderecamentoArea.findByPk(id);
    } catch (error) {
        console.error('Erro ao buscar área de endereçamento:', error);
        throw error;
    }
};

module.exports.create = async data => {
    try {
        return await EnderecamentoArea.create(data);
    } catch (error) {
        console.error('Erro ao criar área de endereçamento:', error);
        throw error;
    }
};

module.exports.update = async (id, data) => {
    try {
        const area = await EnderecamentoArea.findByPk(id);
        if (!area) throw new Error('Área não encontrada');
        return await area.update(data);
    } catch (error) {
        console.error('Erro ao atualizar área de endereçamento:', error);
        throw error;
    }
};

module.exports.delete = async id => {
    try {
        const area = await EnderecamentoArea.findByPk(id);
        if (!area) throw new Error('Área não encontrada');
        return await area.destroy();
    } catch (error) {
        console.error('Erro ao deletar área de endereçamento:', error);
        throw error;
    }
};
