const Op = require('sequelize').Op;
const ProdEngenharia = require('../../models/auxiliares/prod_engenharia.js');
const Produto = require('../../models/compra/produto.js');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
    if (typeof req.query.offset === 'undefined') {
        var offset = 0;
    } else {
        var offset = parseInt(req.query.offset);
    }
    if (typeof req.query.limit === 'undefined') {
        var limit = 100;
    } else {
        var limit = parseInt(req.query.limit);
    }

    var campo = "codigo";
    var ordem = "desc";
    if (typeof req.query.ordem !== 'undefined') {
        var req_ordem = JSON.parse(req.query.ordem);
        if (typeof req_ordem[0].campo !== 'undefined') {
            campo = req_ordem[0].campo;
        }
        if (typeof req_ordem[0].ordem !== 'undefined') {
            var ordem = req_ordem[0].ordem;
        }
    }

    var where = [];

    if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
        where.push({ 
            [Op.or]: { 
                codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, 
                nome: { [Op.like]: `%${req.query.texto}%` } 
            } 
        });
    }

    if (typeof req.query.produto !== 'undefined' && req.query.produto != '') {
        where.push({ produto: req.query.produto });
    }

    let prod_engenharia = null;
    let order_obj = [[campo, ordem]];

    if (limit == -1) {
        prod_engenharia = await ProdEngenharia.findAll({ 
            where: where, 
            order: order_obj,
            raw: true
        });
    } else {
        prod_engenharia = await ProdEngenharia.findAll({ 
            where: where, 
            offset: offset, 
            limit: limit, 
            order: order_obj,
            raw: true
        });
    }

    if (prod_engenharia.length > 0) {
        // Extrai todos os códigos de produtos distintos
        const produtosIds = [...new Set(prod_engenharia.map(item => item.subproduto))];
        
        // Busca todos os produtos de uma vez
        const produtos = await Produto.findAll({
            where: {
                codigo: { [Op.in]: produtosIds }
            },
            raw: true
        });

        const produtosMap = {};
        produtos.forEach(produto => {
            produtosMap[produto.codigo] = produto;
        });

        // Adiciona as informações do produto a cada item de prod_engenharia
        prod_engenharia = prod_engenharia.map(item => {
            return {
                ...item,
                produto_info: produtosMap[item.subproduto] || null
            };
        });
    }

    const prod_engenharia_count = await ProdEngenharia.count({ where });
    res.json({ "total": prod_engenharia_count, "data": prod_engenharia });
}

module.exports.read = async function(req, res) {
    const prod_engenharia = await ProdEngenharia.findOne({ 
        where: { 
            codigo: helper.verificarDecodificarPk(req.params.id) 
        },
        raw: true
    });

    if (!prod_engenharia) {
        return res.status(404).json({
            success: false,
            message: "Registro não encontrado"
        });
    }

    res.json({
        success: true,
        data: prod_engenharia
    });
}


module.exports.create = async function(req, res) {
    let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const prod_engenharia = await ProdEngenharia.create(req.body);
	res.json(prod_engenharia);
}

module.exports.update = async function(req, res) {
  try {

    if (!Array.isArray(req.body)) {
      return res.status(400).json({
        success: false,
        message: "O corpo da requisição deve ser um array de produtos"
      });
    }

    const resultados = [];
    const dataAtual = new Date();

    for (const item of req.body) {
      try {
        if (!item.produto || !item.setor || item.estoque === undefined || !item.data_ultima_atualizacao) {
          resultados.push({
            produto: item.produto || 'não informado',
            success: false,
            message: "Dados incompletos para o produto"
          });
          continue;
        }

        // Busca o registro no banco de dados
        const registro = await ProdEngenharia.findOne({
          where: {
            produto: item.produto,
            setor: item.setor
          }
        });

        if (!registro) {
          resultados.push({
            produto: item.produto,
            success: false,
            message: "Produto não encontrado no setor especificado"
          });
          continue;
        }

        // Atualiza o estoque
        const estoqueAtual = parseFloat(registro.estoque);
        const quantidade = parseFloat(item.estoque);

        if (isNaN(estoqueAtual) || isNaN(quantidade)) {
          resultados.push({
            produto: item.produto,
            success: false,
            message: "Valores de estoque inválidos"
          });
          continue;
        }

        const novoEstoque = quantidade;
        await registro.update({
          estoque: novoEstoque.toFixed(7),
          data_ultima_atualizacao: item.data_ultima_atualizacao || dataAtual
        });

        resultados.push({
          produto: item.produto,
          success: true,
          message: "Estoque atualizado com sucesso",
          estoque_anterior: estoqueAtual,
          estoque_novo: novoEstoque,
          data_atualizacao: item.data_ultima_atualizacao || dataAtual
        });

      } catch (error) {
        resultados.push({
          produto: item.produto || 'não informado',
          success: false,
          message: error.message
        });
      }
    }

    // Verifica se todos os resultados foram bem-sucedidos
    const todosSucesso = resultados.every(r => r.success);

    // Retorna a resposta apropriada
    res.status(todosSucesso ? 200 : 207).json({
      success: todosSucesso,
      message: todosSucesso ?
        "Todos os produtos foram atualizados" :
        "Alguns produtos não foram atualizados",
      results: resultados
    });

  } catch (error) {
    console.error("Erro na atualização de estoque:", error);
    res.status(500).json({
      success: false,
      message: "Erro interno no servidor",
      error: error.message
    });
  }
};

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];
	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await ProdEngenharia.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Engenharia do Produto ${id} removida(s).`
			});
		} else {
			res.send({
				message: `Engenharia do Produto ${id} nãoo encontrada(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção da(s) Engenharia do Produto " + id
		});
	});
}