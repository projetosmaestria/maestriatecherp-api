const TabelaPrecoService = require('../../services/financeiro/tabela_preco');
const helper = require('../../utils/helper.util');
const cadastro = require('../compra/tabela_preco_cadastro');

/*
 * /tabela_precos e /tab_precos: consulta usada pelas vendas e pela nota de entrada (GET sem alteração). A gravação
 * (POST/PUT, sem uso nas telas) confere as permissões do cadastro (024) e a exclusão segue a regra do cadastro de
 * Tabelas de preços (controllers/compra/tabela_preco_cadastro.js: tudo ou nada, 409 se estiver em uso). O cadastro
 * do SAX Web usa /tabela_preco_cadastro.
 */
async function permitido(req, res, chave, acao) {
	if (await helper.verificarPermissao(cadastro.PERMISSOES[chave][0], req.userId)) return true;
	res.status(403).json({ message: cadastro.mensagemPermissao(acao, cadastro.PERMISSOES[chave]) });
	return false;
}

module.exports.index = async function(req, res) {
	// try{
		let params = req.query
		const result = await TabelaPrecoService.list(params)
		const tabelas = result.data
		for(let i = 0; i < tabelas.length; i++){
			tabelas[i].codigo = helper.verificarCodificarPk(tabelas[i].codigo)
		}
		
		res.json({ "total": result.count, "data": tabelas })
	// }catch(erro){
	// 	res.status(500).send({erro})
	// }
}

module.exports.produto = async (req, res)=>{
    const tabelas = await TabelaPrecoService.produto(helper.verificarDecodificarPk(req.params))
    for(let i = 0; i < tabelas.length; i++){
        tabelas[i].codigo = helper.verificarCodificarPk(tabelas[i].codigo)
    }
    res.json({ "total": tabelas.length, "data": tabelas })
}

module.exports.read = async function(req, res) {
	try{
		const params = {
			codigo: helper.verificarDecodificarPk(req.params.id),
			cliente: req.query.cliente,
			vendedor: req.query.vendedor,
			produto: req.query.produto,
		}

		const tabela = await TabelaPrecoService.details(params)
		if(tabela != null){
			tabela.codigo = helper.verificarCodificarPk(tabela.codigo)
			for(let i = 0; i < tabela.clientes.length; i++){
				tabela.clientes[i].codigo = helper.verificarCodificarPk(tabela.clientes[i].codigo)
				tabela.clientes[i].tabela = helper.verificarCodificarPk(tabela.clientes[i].tabela)
				tabela.clientes[i].cliente = helper.verificarCodificarPk(tabela.clientes[i].cliente)
			}
			for(let i = 0; i < tabela.produtos.length; i++){
				tabela.produtos[i].codigo = helper.verificarCodificarPk(tabela.produtos[i].codigo)
				tabela.produtos[i].tabela = helper.verificarCodificarPk(tabela.produtos[i].tabela)
				tabela.produtos[i].cliente = helper.verificarCodificarPk(tabela.produtos[i].cliente)
			}
		}

		res.json(tabela)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	if (!await permitido(req, res, 'novo', 'cadastrar tabelas de preços')) return;
	try{
		const tabela = await TabelaPrecoService.create(req.body);
		tabela.codigo = helper.verificarCodificarPk(tabela.codigo)
		
		res.json(tabela);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	if (!await permitido(req, res, 'alterar', 'alterar tabelas de preços')) return;
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)
        
        if(pReq.clientes != undefined){
            for(let i = 0; i < pReq.clientes.length; i++){
                pReq.clientes[i].codigo = helper.verificarDecodificarPk(pReq.clientes[i].codigo)
                pReq.clientes[i].tabela = helper.verificarDecodificarPk(pReq.clientes[i].tabela)
                pReq.clientes[i].cliente = helper.verificarDecodificarPk(pReq.clientes[i].cliente)
            }
        }
        if(pReq.produtos != undefined){
            for(let i = 0; i < pReq.produtos.length; i++){
                pReq.produtos[i].codigo = helper.verificarDecodificarPk(pReq.produtos[i].codigo)
                pReq.produtos[i].tabela = helper.verificarDecodificarPk(pReq.produtos[i].tabela)
                pReq.produtos[i].produto = helper.verificarDecodificarPk(pReq.produtos[i].produto)
            }
        }

		let tabela = await TabelaPrecoService.update(pReq)
		
		tabela.codigo = helper.verificarCodificarPk(tabela.codigo)
		
		res.json(tabela);
	}catch(erro){
		res.status(500).send(erro)
	}
}

// Exclusão pela regra do cadastro (024.04, tudo ou nada, 409 se estiver em uso, vínculos e auditoria)
module.exports.delete = (req, res) => cadastro.delete(req, res);
