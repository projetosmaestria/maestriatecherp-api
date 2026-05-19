const Op = require('sequelize').Op;
const Prod_notas = require('../../models/vendas/prod_notas');
const Transacao = require('../../models/geral/transacoes');
const Produto = require('../../models/compra/produto');
const ProdutoSetor = require('../../models/compra/produto_setor');
const Faturamento = require('../../models/financeiro/faturamentos');

module.exports.create = async function (prod_nota) {
    try {
        //busca a transacao para verificar movim. estoque
        if (typeof prod_nota.transacao !== 'undefined' && prod_nota.transacao != '') {
            let whereTransacao = { codigo: prod_nota.transacao };

            // Recupera o faturamento para aplicar o filtro por filial e evitar conflitos de transacoes entre filiais
            if (prod_nota.chave_mvto) {
                const faturamento = await Faturamento.findOne({ where: { codigo: prod_nota.chave_mvto } });
                if (faturamento && faturamento.filial) {
                    whereTransacao.filial = faturamento.filial;
                }
            }

            var transacao = await Transacao.findOne({ where: whereTransacao });

            if (transacao != null) {
                prod_nota.ent_sai = transacao.ent_sai;
            }

            var produto = await Produto.findOne({ where: { codigo: prod_nota.produto_id } });
            if (produto != null) {
                let mov_estoque = transacao.mov_estoque;

                let charArray = mov_estoque.split('');
                let mov_estoque_list = [];
                for (let i = 0; i < charArray.length; i++) {
                    mov_estoque_list.push(charArray[i]);
                }

                let tipo_produto = produto.tipo;

                if (mov_estoque_list[tipo_produto] == "N") {
                    prod_nota.ent_sai = "X";
                }

                if (transacao != null) {
                    if (transacao.mov_saldo != "N" && produto.mov_saldo == "S") {
                        prod_nota.mov_saldo = "S";
                    }
                }
                
                if (produto.mov_saldo == "S") {
                    var produtoSetor = await ProdutoSetor.findOne({ where: { produto: prod_nota.produto_id, setor: prod_nota.setor } });
                    
                    if (produtoSetor) {
                        //somar prod_setor
                        if (prod_nota.ent_sai == "E") {
                            await produtoSetor.update({ estoque: parseFloat(produtoSetor.estoque) + parseFloat(prod_nota.quantidade) })
                        }
                        //subtrair prod_setor
                        else if (prod_nota.ent_sai == "S") {
                            await produtoSetor.update({ estoque: parseFloat(produtoSetor.estoque) - parseFloat(prod_nota.quantidade) })
                        }
                    }
                }
            }
        }

        if (typeof prod_nota.unidade === 'undefined' || prod_nota.unidade == '') {
            prod_nota.unidade = "UN";
        }
        if (typeof prod_nota.cfop === 'undefined' || prod_nota.cfop == '') {
            prod_nota.cfop = "1.102";
        }

        const prodNotaSalvo = await Prod_notas.create(prod_nota)

        return await this.details(prodNotaSalvo);
    } catch (erro) {
        console.log(erro)
        throw erro
    }
}

module.exports.details = async function (params) {
	let prod_notas = await Prod_notas.findOne({ where: { codigo: params.codigo } });

	if (prod_notas != null) {
		prod_notas = prod_notas.dataValues
	}

    return prod_notas
}