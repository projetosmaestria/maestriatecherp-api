const VinculoProdEnderecamento = require('../../models/enderecamento/vinculo_prod_enderecamento');
const Enderecamento = require('../../models/enderecamento/enderecamento');
const Produto = require('../../models/compra/produto');

module.exports.list = async params => {
    try {
        const vinculos = await VinculoProdEnderecamento.findAll({
            where: params
        });

        if (vinculos.length === 0) return [];

        // Busca os produtos separadamente para evitar erro de cross-database join
        const produtoIds = vinculos.map(v => v.produto_id);
        const produtos = await Produto.findAll({
            where: { codigo: produtoIds }
        });

        // Associa os dados do produto manualmente
        return vinculos.map(v => {
            const data = v.get({ plain: true });
            const produtoInfo = produtos.find(p => p.codigo === v.produto_id);
            if (produtoInfo) {
                data.produto = produtoInfo.get({ plain: true });
            }
            return data;
        });
    } catch (error) {
        console.error('Erro ao listar vínculos de produtos ao endereçamento:', error);
        throw error;
    }
};

module.exports.sync = async (enderecamento_id, produtos) => {
    try {
        // Remove vínculos existentes para este endereçamento
        await VinculoProdEnderecamento.destroy({
            where: { enderecamento_id: enderecamento_id }
        });

        // Cria os novos vínculos
        if (produtos && produtos.length > 0) {
            const data = produtos.map(p => {
                // Se for apenas o ID, usa valores padrão, se for objeto, extrai os campos
                const p_id = typeof p === 'object' ? p.produto_id : p;
                const min = typeof p === 'object' ? (parseInt(p.qtd_minima) || 0) : 0;
                const max = typeof p === 'object' ? (parseInt(p.qtd_maxima) || 0) : 0;

                return {
                    enderecamento_id: enderecamento_id,
                    produto_id: p_id,
                    qtd_minima: min,
                    qtd_maxima: max
                };
            });
            await VinculoProdEnderecamento.bulkCreate(data);
        }

        return { success: true };
    } catch (error) {
        console.error('Erro ao sincronizar vínculos de produtos ao endereçamento:', error);
        throw error;
    }
};

module.exports.deleteByEnderecamento = async (enderecamento_id) => {
    try {
        return await VinculoProdEnderecamento.destroy({
            where: { enderecamento_id: enderecamento_id }
        });
    } catch (error) {
        console.error('Erro ao deletar vínculos de produtos:', error);
        throw error;
    }
};

module.exports.listByProductBarcode = async barcode => {
    try {
        const Op = require('sequelize').Op;
        // Busca o produto pelo código de barras
        const produto = await Produto.findOne({
            where: {
                [Op.or]: [
                    { num_fabricante: barcode },
                    { outro_cod: barcode }
                ]
            }
        });

        if (!produto) return [];

        const vinculos = await VinculoProdEnderecamento.findAll({
            where: { produto_id: produto.codigo },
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

        return vinculos.map(v => {
            const data = v.get({ plain: true });
            const enderecamento = data.enderecamento;
            if (enderecamento) {
                enderecamento.qtd_minima = data.qtd_minima;
                enderecamento.qtd_maxima = data.qtd_maxima;
            }
            return enderecamento;
        });
    } catch (error) {
        console.error('Erro ao listar endereçamentos por código de barras:', error);
        throw error;
    }
};
