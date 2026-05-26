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
        // Filtra pelo código da filial quando informado
        if (params.filial_id) where.filial_id = params.filial_id;
        if (params.ativo) where.ativo = params.ativo;

        options.where = where;
        options.order = [['descricao', 'ASC']];

        const Empresa = require('../../models/parametro/empresa');
        const Setor = require('../../models/compra/setor');
        
        options.include = [
            { model: Empresa, as: 'empresa', attributes: ['codigo', 'nome_fantasia', 'razao_social'] },
            { model: Setor, as: 'setor', attributes: ['codigo', 'nome'] }
        ];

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
