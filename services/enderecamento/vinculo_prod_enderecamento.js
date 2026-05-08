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
        // Busca configurações do endereçamento
        const enderecamento = await Enderecamento.findByPk(enderecamento_id);
        if (!enderecamento) throw new Error('Endereçamento não encontrado');

        const totalProdutos = produtos ? produtos.length : 0;
        const qtdMinima = Number(enderecamento.qtd_minima || 0);
        const qtdMaxima = Number(enderecamento.qtd_maxima || 0);

        // Validação de quantidade mínima
        if (totalProdutos < qtdMinima) {
            throw new Error(`A quantidade mínima de produtos para este endereço é ${Math.floor(qtdMinima)}. Você tentou salvar com ${totalProdutos} produtos.`);
        }

        // Validação de quantidade máxima (apenas se qtd_maxima > 0)
        if (qtdMaxima > 0 && totalProdutos > qtdMaxima) {
            throw new Error(`A quantidade máxima de produtos para este endereço é ${Math.floor(qtdMaxima)}. Você tentou salvar com ${totalProdutos} produtos.`);
        }

        // Remove vínculos existentes para este endereçamento
        await VinculoProdEnderecamento.destroy({
            where: { enderecamento_id: enderecamento_id }
        });

        // Cria os novos vínculos
        if (produtos && produtos.length > 0) {
            const data = produtos.map(produto_id => ({
                enderecamento_id: enderecamento_id,
                produto_id: produto_id
            }));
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
            return data.enderecamento;
        });
    } catch (error) {
        console.error('Erro ao listar endereçamentos por código de barras:', error);
        throw error;
    }
};
