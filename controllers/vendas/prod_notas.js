const Prod_notas = require('../../models/vendas/prod_notas');
const helper = require('../../utils/helper.util');
const ProdNotasService = require('../../services/vendas/prod_notas');
const EstoqueMovimento = require('../../services/estoque/movimento');
const Produto = require('../../models/compra/produto')
const Empresa = require('../../models/parametro/empresa');
const Faturamento = require('../../models/financeiro/faturamentos');

module.exports.index = async function(req, res) {
    try{
        let params = req.query;
        var where = [];

        // Filtro por cliente
        if (typeof req.query.cliente !== 'undefined' && req.query.cliente != '') {
            where.push({ cliente: `${req.query.cliente}` });
        }

        // Filtro por chave_mvto
        if (typeof req.query.chave_mvto !== 'undefined' && req.query.chave_mvto != '') {
            where.push({ chave_mvto: `${req.query.chave_mvto}` });
        }

        // Se houver filtros, aplica na consulta
        if (where.length > 0) {
            params.where = { [Op.and]: where };
        }

        const prod_notas = await Prod_notas.list(params);

        for(let i = 0; i < prod_notas.length; i++){
            prod_notas[i].codigo = helper.verificarCodificarPk(prod_notas[i].codigo);
        }

        res.json({ "total": prod_notas.length, "data": prod_notas });
    }catch(erro){
        res.status(500).send({erro});
    }
}

module.exports.read = async function(req, res) {
    try {
        let prod_notas = await ProdNotasService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
        res.json(prod_notas)
    } catch (erro) {
        res.status(500).send({ erro })
    }
}

module.exports.create = async function (req, res) {
    try {
        req.body.codigo = helper.verificarDecodificarPk(req.body.codigo);

        // Valida a regra de produto repetido antes de inserir
        const chave_mvto = req.body.chave_mvto;
        const produto_id = req.body.produto_id;

        if (chave_mvto && produto_id) {
            // Busca o faturamento para obter a filial
            const faturamento = await Faturamento.findOne({ where: { codigo: chave_mvto } });

            if (faturamento && faturamento.filial) {
                // Busca a empresa para verificar o campo ver_repetido
                const empresa = await Empresa.findOne({ where: { codigo: faturamento.filial } });

                if (empresa && empresa.ver_repetido === 'S') {
                    // Verifica se o produto já foi inserido nesta nota
                    const produtoExistente = await Prod_notas.findOne({
                        where: { chave_mvto: chave_mvto, produto_id: produto_id }
                    });

                    if (produtoExistente) {
                        return res.status(409).json({
                            error: 'Produto duplicado não permitido',
                            message: `O produto ${produto_id} já foi adicionado nesta nota. A empresa não permite inserir o mesmo produto mais de uma vez.`
                        });
                    }
                }
            }
        }

        let data = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
        let hora = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo" });
        let dataUS = helper.dateBRToUS(data);
        
        req.body.data_mvto = dataUS;
        req.body.hora_mvto = hora;

        const prod_nota = await ProdNotasService.create(req.body, { req });
        
        res.json(prod_nota);
    } catch (erro) {
        if (EstoqueMovimento.responderErro(res, erro)) return;
        console.error('Erro ao incluir item no faturamento:', erro);
        res.status(500).send(erro.message || 'Erro interno do servidor');
    }
}

// Itens de movimento não são alterados nem excluídos por esta rota: mexeriam no estoque sem a rotina única.
// A alteração/exclusão é feita pela tela de origem (exclusão do faturamento, estorno do PPCP...).
module.exports.update = async function(req, res) {
    res.status(405).json({ message: 'Os itens do faturamento não são alterados por esta rota. Para corrigir um item, exclua o faturamento (o estoque é devolvido) e lance de novo.' });
}

module.exports.delete = async function(req, res) {
    res.status(405).json({ message: 'Os itens do faturamento não são excluídos por esta rota. Exclua o faturamento inteiro (Faturamentos > Excluir): o estoque é devolvido pela rotina de estoque.' });
}

module.exports.buscarPorChaveMvto = async function(req, res) {
    try {
        const chave_mvto = req.params.chave_mvto;
        const prod_notas = await Prod_notas.findAll({ where: { chave_mvto: chave_mvto } });

        // Para cada registro, buscar todos os dados do produto
        const result = [];
        for (let i = 0; i < prod_notas.length; i++) {
            const prodNota = prod_notas[i].get({ plain: true });
            prodNota.codigo = helper.verificarCodificarPk(prodNota.codigo);

            // Buscar dados do produto
            if (prodNota.produto_id) {
                const produto = await Produto.findOne({ where: { codigo: prodNota.produto_id } });
                prodNota.produto = produto ? produto.get({ plain: true }) : null;
            }

            result.push(prodNota);
        }

        res.json({ "total": result.length, "data": result });
    } catch(erro) {
        res.status(500).send({ erro });
    }
};