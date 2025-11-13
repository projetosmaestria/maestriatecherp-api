const Prod_notas = require('../../models/vendas/prod_notas');
const helper = require('../../utils/helper.util');
const ProdNotasService = require('../../services/vendas/prod_notas');
const Produto = require('../../models/compra/produto')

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
        //console.log('Recebendo requisição em prod_notas.create');
        //console.log('Body recebido:', req.body);
        
        req.body.codigo = helper.verificarDecodificarPk(req.body.codigo);
        //console.log('Código após decodificação:', req.body.codigo);

        let data = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
        let hora = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo" });
        let dataUS = helper.dateBRToUS(data);
        
        req.body.data_mvto = dataUS;
        req.body.hora_mvto = hora;
        
        //console.log('Dados antes de criar:', req.body);

        const prod_nota = await ProdNotasService.create(req.body);
        //console.log('Registro criado com sucesso:', prod_nota);
        
        res.json(prod_nota);
    } catch (erro) {
        //console.error('Erro em prod_notas.create:', erro);
        //console.error('Stack trace:', erro.stack);
        res.status(500).send(erro.message || 'Erro interno do servidor');
    }
}

module.exports.update = async function(req, res) {
    try{
        const pReq = req.body;
        pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

        let prod_notas = await Prod_notas.update(pReq)
        
        prod_notas.codigo = helper.verificarCodificarPk(prod_notas.codigo)
        res.json(prod_notas);
    }catch(erro){
        res.status(500).send(erro)
    }
}

module.exports.delete = async function(req, res) {
    const id = req.params.id;
    var list_ids = [];

    id.split(',').forEach(function (value) {
        list_ids.push(helper.verificarDecodificarPk(value));
    });

    try{
        const prod_notas = await Prod_notas.delete(list_ids);
        res.json(prod_notas);
    }catch(erro){
        res.status(500).send(erro)
    }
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