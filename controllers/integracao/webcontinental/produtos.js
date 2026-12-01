const ProdutoService = require("../../services/compras/produto")

function JsonMaker(produto){
    return new {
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
module.exports.index = (req,res)=>{}
module.exports.read = (req,res)=>{}

module.exports.create = (req,res)=>{
    const url = 'https://portal-hlgnew.hubba.pro/infoarapi/api/integracoes/produto?token={Token}&referencia={Código Referencia}&origin=conector'
    const produto = ProdutoService.details({ codigo: req.param.id })
    const post_data = JsonMaker(produto)

    // An object of options to indicate where to post to
    var post_options = {
        host: url,
        port: '80',
        //path: '/compile',
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': Buffer.byteLength(post_data)
        }
    };
  
    // Set up the request
    var post_req = http.request(post_options, function(res) {
        res.setEncoding('utf8');
        res.on('data', function (chunk) {
            console.log('Response: ' + chunk);
        });
    });
  
    // post the data
    post_req.write(post_data);
    post_req.end();
}

module.exports.update = (req,res)=>{
    const url = 'https://portal-hlgnew.hubba.pro/infoarapi/api/integracoes/produto/{SKU}?token={Token}&referencia={CódigoReferencia}&origin=conector'
    const produto = ProdutoService.details({ codigo: req.param.id })
    const post_data = JsonMaker(produto)

    // An object of options to indicate where to post to
    var post_options = {
        host: url,
        port: '80',
        //path: '/compile',
        method: 'PUT',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': Buffer.byteLength(post_data)
        }
    };
  
    // Set up the request
    var post_req = http.request(post_options, function(res) {
        res.setEncoding('utf8');
        res.on('data', function (chunk) {
            console.log('Response: ' + chunk);
        });
    });
  
    // post the data
    post_req.write(post_data);
    post_req.end();
}