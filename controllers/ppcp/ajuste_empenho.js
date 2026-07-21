const AjusteEmpenho = require('../../models/ppcp/ajuste_empenho');

module.exports.criarAjusteEmpenho = async function(dados) {
    try {
        // Insere o ajuste de empenho associado à ordem de produção
        const novoAjuste = await AjusteEmpenho.create({
            producao: dados.producao,
            produto: dados.produto,
            setor: dados.setor,
            item: dados.item,
            custo: dados.custo,
            quantidade: dados.quantidade
        });
        return novoAjuste;
    } catch (err) {
        console.error("[AJUSTE EMPENHO] Erro ao salvar ajuste de empenho:", err);
        throw err;
    }
};
