const EnderecamentoSetor = require('../../models/enderecamento/enderecamento_setor');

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
        if (params.ativo) where.ativo = params.ativo;
        if (params.filial_id) where.filial_id = params.filial_id;

        options.where = where;
        options.order = [['descricao', 'ASC']];

        const EnderecamentoArea = require('../../models/enderecamento/enderecamento_area');
        const Empresa = require('../../models/parametro/empresa');

        // Inclui a área e a empresa (filial) diretamente no setor
        options.include = [
            {
                model: EnderecamentoArea,
                as: 'area',
                include: [
                    { model: Empresa, as: 'empresa', attributes: ['codigo', 'nome_fantasia', 'razao_social'] }
                ]
            },
            { model: Empresa, as: 'empresa', attributes: ['codigo', 'nome_fantasia', 'razao_social'] }
        ];

        return await EnderecamentoSetor.findAll(options);
    } catch (error) {
        console.error('Erro ao listar setores de endereçamento:', error);
        throw error;
    }
};


module.exports.getById = async id => {
    try {
        const EnderecamentoArea = require('../../models/enderecamento/enderecamento_area');
        const Empresa = require('../../models/parametro/empresa');
        return await EnderecamentoSetor.findByPk(id, {
            include: [
                {
                    model: EnderecamentoArea,
                    as: 'area',
                    include: [
                        { model: Empresa, as: 'empresa', attributes: ['codigo', 'nome_fantasia', 'razao_social'] }
                    ]
                },
                { model: Empresa, as: 'empresa', attributes: ['codigo', 'nome_fantasia', 'razao_social'] }
            ]
        });
    } catch (error) {
        console.error('Erro ao buscar setor de endereçamento:', error);
        throw error;
    }
};

module.exports.create = async data => {
    try {
        return await EnderecamentoSetor.create(data);
    } catch (error) {
        console.error('Erro ao criar setor de endereçamento:', error);
        throw error;
    }
};

module.exports.update = async (id, data) => {
    try {
        const setor = await EnderecamentoSetor.findByPk(id);
        if (!setor) throw new Error('Setor não encontrado');
        return await setor.update(data);
    } catch (error) {
        console.error('Erro ao atualizar setor de endereçamento:', error);
        throw error;
    }
};

module.exports.delete = async id => {
    try {
        const setor = await EnderecamentoSetor.findByPk(id);
        if (!setor) throw new Error('Setor não encontrado');
        return await setor.destroy();
    } catch (error) {
        console.error('Erro ao deletar setor de endereçamento:', error);
        throw error;
    }
};
