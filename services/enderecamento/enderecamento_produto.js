const Op = require('sequelize').Op;
const EnderecamentoProduto = require('../../models/enderecamento/enderecamento_produto');
const Enderecamento = require('../../models/enderecamento/enderecamento');
const Produto = require('../../models/compra/produto');

module.exports.list = async params => {
    try {
        const result = await EnderecamentoProduto.findAll({
            where: params,
            include: [
                { model: Enderecamento, as: 'enderecamento' },
                { model: Produto, as: 'produto' }
            ]
        });

        return result.map(item => {
            const data = item.get({ plain: true });
            data.id_enderecamento = data.enderecamento;
            data.id_produto = data.produto;
            delete data.enderecamento;
            delete data.produto;
            return data;
        });
    } catch (error) {
        console.error('Erro ao listar endereçamentos de produtos:', error);
        throw error;
    }
};

module.exports.getById = async id => {
    try {
        const item = await EnderecamentoProduto.findByPk(id, {
            include: [
                { model: Enderecamento, as: 'enderecamento' },
                { model: Produto, as: 'produto' }
            ]
        });

        if (!item) return null;

        const data = item.get({ plain: true });
        data.id_enderecamento = data.enderecamento;
        data.id_produto = data.produto;
        delete data.enderecamento;
        delete data.produto;

        return data;
    } catch (error) {
        console.error('Erro ao buscar endereçamento de produto:', error);
        throw error;
    }
};

module.exports.create = async data => {
    try {
        return await EnderecamentoProduto.create(data);
    } catch (error) {
        console.error('Erro ao criar endereçamento de produto:', error);
        throw error;
    }
};

module.exports.update = async (id, data) => {
    try {
        const item = await EnderecamentoProduto.findByPk(id);
        if (!item) throw new Error('Vínculo de produto não encontrado');
        return await item.update(data);
    } catch (error) {
        console.error('Erro ao atualizar endereçamento de produto:', error);
        throw error;
    }
};

module.exports.delete = async id => {
    try {
        const item = await EnderecamentoProduto.findByPk(id);
        if (!item) throw new Error('Vínculo de produto não encontrado');
        return await item.destroy();
    } catch (error) {
        console.error('Erro ao deletar endereçamento de produto:', error);
        throw error;
    }
};

module.exports.listByProductBarcode = async barcode => {
    try {
        // Busca o produto pelo código de barras (num_fabricante ou outro_cod)
        const produto = await Produto.findOne({
            where: {
                [Op.or]: [
                    { num_fabricante: barcode },
                    { outro_cod: barcode }
                ]
            }
        });

        if (!produto) return [];

        const result = await EnderecamentoProduto.findAll({
            where: { produto: produto.codigo },
            include: [
                { 
                    model: Enderecamento, 
                    as: 'enderecamento',
                    include: [
                        { model: require('../../models/enderecamento/enderecamento_area'), as: 'area' },
                        { model: require('../../models/enderecamento/enderecamento_setor'), as: 'setor' }
                    ]
                }
            ]
        });

        return result.map(item => {
            const data = item.get({ plain: true });
            return data.enderecamento;
        });
    } catch (error) {
        console.error('Erro ao listar endereçamentos por código de barras:', error);
        throw error;
    }
};
