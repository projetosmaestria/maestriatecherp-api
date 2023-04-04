const ProdutoService = require("../../services/compras/produto")

module.exports.index = (req,res)=>{}
module.exports.read = (req,res)=>{}

module.exports.create = (req,res)=>{
    const produto = ProdutoService.details({ codigo: req.param.id })

    const json = new {
        codigoReferencia: produto.codigo,
        nome: produto.descricao_reduz,
        descricaoComercial: produto.descricao_ecommerce,
        garantia: produto.garantia,
        marca: produto.marca.descricao,
        // "larguraEmbalado": float,
        // "alturaEmbalado": float,
        // "profundidadeEmbalado": float,
        // "pesoEmbalado": float,
        // "larguraMontado": float,
        // "alturaMontado": float,
        // "profundidadeMontado": float,
        pesoMontado: produto.peso,
        // "ean": "string",
        // "ncm": "string",
        preco: produto.tabela.produto.preco,
        precoPromocional:produto.tabela.produto.promocao,
        // "quantidadeEstoque": float,
        estoqueMinimo: produto.estoque_min,
        indAtivo: produto.ativo=='S'?true:false,
        linkVideo: produto.url_video,
        // “linkImagens”: [] “string”,
        // "valorFrete": float,
        // "crossdoc": integer
    }
}

module.exports.update = (req,res)=>{}