const VinculoProdEnderRequisicao = require('../../models/enderecamento/vinculo_prod_ender_requisicao');
const Enderecamento = require('../../models/enderecamento/enderecamento');
const Produto = require('../../models/compra/produto');

module.exports.list = async params => {
    try {
        const queryParams = { ...params };
        if (queryParams.situacao) {
            const situacaoStr = String(queryParams.situacao).toUpperCase().trim();
            // Remove o filtro de situacao para trazer todos se for solicitado 'ALL', 'T', 'TODAS' ou 'P,F'
            if (situacaoStr === 'ALL' || situacaoStr === 'T' || situacaoStr === 'TODAS' || situacaoStr === 'TODOS' || situacaoStr === 'P,F' || situacaoStr === 'P, F') {
                delete queryParams.situacao;
            } else if (situacaoStr === 'P' || situacaoStr === 'F') {
                queryParams.situacao = situacaoStr;
            }
        } else {
            // Se nao enviado, mantem padrao 'P' (pendentes) no carregamento inicial
            queryParams.situacao = 'P';
        }

        const requisicoes = await VinculoProdEnderRequisicao.findAll({
            where: queryParams,
            include: [
                { model: Enderecamento, as: 'enderecamento' }
            ],
            order: [['id', 'DESC']]
        });

        if (requisicoes.length === 0) return { data: [], total: 0 };

        const produtoIds = requisicoes.map(r => r.produto_id);
        const produtos = await Produto.findAll({
            where: { codigo: produtoIds }
        });

        const data = requisicoes.map(r => {
            const reqData = r.get({ plain: true });
            const produtoInfo = produtos.find(p => p.codigo === r.produto_id);
            if (produtoInfo) {
                reqData.produto = produtoInfo.get({ plain: true });
            }
            return reqData;
        });

        return { data: data, total: data.length };
    } catch (error) {
        console.error('Erro ao listar requisições:', error);
        throw error;
    }
};

module.exports.create = async (data) => {
    try {
        const existente = await VinculoProdEnderRequisicao.findOne({
            where: {
                produto_id: data.produto_id,
                situacao: 'P'
            }
        });

        if (existente) {
            throw new Error('Este produto já possui uma requisição em aberto.');
        }

        return await VinculoProdEnderRequisicao.create(data);
    } catch (error) {
        console.error('Erro ao criar requisição:', error);
        throw error;
    }
};

module.exports.finish = async (id) => {
    try {
        const requisicao = await VinculoProdEnderRequisicao.findByPk(id);
        if (!requisicao) {
            throw new Error('Requisição não encontrada.');
        }
        requisicao.situacao = 'F';
        await requisicao.save();
        return { success: true };
    } catch (error) {
        console.error('Erro ao finalizar requisição:', error);
        throw error;
    }
};
