const VinculoProdEnderecamento = require('../../models/enderecamento/vinculo_prod_enderecamento');
const Enderecamento = require('../../models/enderecamento/enderecamento');
const EnderecamentoArea = require('../../models/enderecamento/enderecamento_area');
const Produto = require('../../models/compra/produto');
const ProdutoSetor = require('../../models/compra/produto_setor');

// Recalcula o campo local_produto no prod_setor após vincular/desvincular produtos
async function recalcularLocalProduto(enderecamento_id, produtoIds) {
    try {
        if (!produtoIds || produtoIds.length === 0) return;

        // Busca o endereçamento com a área para obter o setor de estoque vinculado
        const enderecamento = await Enderecamento.findByPk(enderecamento_id, {
            include: [{ model: EnderecamentoArea, as: 'area' }]
        });

        if (!enderecamento || !enderecamento.area || !enderecamento.area.setor_id) {
            console.warn(`Endereçamento ${enderecamento_id} sem área ou setor de estoque configurado — local_produto não atualizado.`);
            return;
        }

        const setorIdEstoque = enderecamento.area.setor_id;

        for (const p_id of produtoIds) {
            // Busca todos os vínculos deste produto com endereçamentos cujas áreas tenham o mesmo setor de estoque
            const vinculosProduto = await VinculoProdEnderecamento.findAll({
                where: { produto_id: p_id },
                include: [{
                    model: Enderecamento,
                    as: 'enderecamento',
                    required: true,
                    include: [{
                        model: EnderecamentoArea,
                        as: 'area',
                        required: true,
                        where: { setor_id: setorIdEstoque }
                    }]
                }]
            });

            // Monta a lista de nomes dos endereçamentos, separados por " / "
            const nomesEnderecamentos = vinculosProduto
                .filter(v => v.enderecamento && v.enderecamento.nome)
                .map(v => v.enderecamento.nome.trim());

            const localProdutoNovo = nomesEnderecamentos.join(' / ');

            // Atualiza o campo LOCAL_PRODUTO no prod_setor para o par produto + setor de estoque
            await ProdutoSetor.update(
                { local_produto: localProdutoNovo },
                { where: { produto: p_id, setor: setorIdEstoque } }
            );
        }
    } catch (error) {
        console.error('Erro ao recalcular local_produto:', error);
    }
}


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
        // Busca vínculos antigos para recalcular depois
        const vinculosAntigos = await VinculoProdEnderecamento.findAll({
            where: { enderecamento_id: enderecamento_id }
        });
        const produtosAntigos = vinculosAntigos.map(v => v.produto_id);

        // Remove vínculos existentes para este endereçamento
        await VinculoProdEnderecamento.destroy({
            where: { enderecamento_id: enderecamento_id }
        });

        let produtosNovos = [];

        // Cria os novos vínculos
        if (produtos && produtos.length > 0) {
            const data = produtos.map(p => {
                // Se for apenas o ID, usa valores padrão, se for objeto, extrai os campos
                const p_id = typeof p === 'object' ? p.produto_id : p;
                const min = typeof p === 'object' ? (parseInt(p.qtd_minima) || 0) : 0;
                const max = typeof p === 'object' ? (parseInt(p.qtd_maxima) || 0) : 0;

                produtosNovos.push(p_id);

                return {
                    enderecamento_id: enderecamento_id,
                    produto_id: p_id,
                    qtd_minima: min,
                    qtd_maxima: max
                };
            });
            await VinculoProdEnderecamento.bulkCreate(data);
        }

        // Junta IDs antigos e novos para recalcular o local_produto
        const produtosAfetados = [...new Set([...produtosAntigos, ...produtosNovos])];
        await recalcularLocalProduto(enderecamento_id, produtosAfetados);

        return { success: true };
    } catch (error) {
        console.error('Erro ao sincronizar vínculos de produtos ao endereçamento:', error);
        throw error;
    }
};

module.exports.deleteByEnderecamento = async (enderecamento_id) => {
    try {
        const vinculosAntigos = await VinculoProdEnderecamento.findAll({
            where: { enderecamento_id: enderecamento_id }
        });
        const produtosAfetados = vinculosAntigos.map(v => v.produto_id);

        const result = await VinculoProdEnderecamento.destroy({
            where: { enderecamento_id: enderecamento_id }
        });

        // Recalcula o local_produto após remoção
        await recalcularLocalProduto(enderecamento_id, produtosAfetados);

        return result;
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
