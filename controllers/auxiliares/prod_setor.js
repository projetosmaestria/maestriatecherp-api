const Op = require('sequelize').Op;
const ProdSetor = require('../../models/compra/produto_setor');
const helper = require('../../utils/helper.util');

module.exports.findByProdutoSetor = async function(req, res) {
    try {
        const { produto, setor } = req.params; 

        console.log('Parâmetros recebidos:', { produto, setor });

        if (!produto || !setor) {
            return res.status(400).json({ 
                success: false,
                message: "Parâmetros 'produto' e 'setor' são obrigatórios" 
            });
        }

        const registro = await ProdSetor.findOne({
            where: {
                produto: parseInt(produto),
                setor: parseInt(setor)
            },
            raw: true
        });

        console.log('Registro encontrado:', registro);

        if (!registro) {
            return res.status(404).json({ 
                success: false,
                message: "Registro não encontrado",
                data: null
            });
        }

        res.json({
            success: true,
            data: registro
        });
    } catch (error) {
        console.error("Erro ao buscar prod_setor:", error);
        res.status(500).json({
            success: false,
            message: "Erro no servidor",
            error: error.message
        });
    }
};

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
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, nome: { [Op.like]: `%${req.query.texto}%` } } });
	}
	if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
		if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } } });
		}
		if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } } });
		}
	}
	if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
		where.push({ ativo: `${req.query.ativo}` });
	}

	let prod_setor = null;
	let order_obj = [[campo, ordem]];
	if (campo.includes("empresa.")) {
		campo = campo.split(".")[1];
		order_obj = [[Empresa, campo, ordem]];
    }
	if (limit == -1)
		prod_setor = await ProdSetor.findAll({ where: where, order: order_obj });
	else
    prod_setor = await ProdSetor.findAll({ where: where, offset: offset, limit: limit, order: order_obj});

	const prod_setor_count = await ProdSetor.count({ where });
	res.json({ "total": prod_setor_count, "data": prod_setor });
}

module.exports.read = async function(req, res) {
    const prod_setor = await ProdSetor.findOne({ 
        where: { 
            codigo: helper.verificarDecodificarPk(req.params.id) 
        },
        raw: true
    });

    if (!prod_setor) {
        return res.status(404).json({
            success: false,
            message: "Registro não encontrado"
        });
    }

    res.json({
        success: true,
        data: prod_setor
    });
}


module.exports.create = async function(req, res) {
    let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const prod_setor = await ProdSetor.create(req.body);
	res.json(prod_setor);
}

module.exports.update = async function(req, res) {
  try {
    console.log("Received request body:", req.body);

    // Verifica se o corpo da requisição é um array
    if (!Array.isArray(req.body)) {
      return res.status(400).json({
        success: false,
        message: "O corpo da requisição deve ser um array de produtos"
      });
    }

    const resultados = [];
    const dataAtual = new Date();

    // Itera sobre cada item no array
    for (const item of req.body) {
      try {
        // Verifica se todos os campos necessários estão presentes
        if (!item.produto || !item.setor || item.estoque === undefined || !item.data_ultima_atualizacao) {
          resultados.push({
            produto: item.produto || 'não informado',
            success: false,
            message: "Dados incompletos para o produto"
          });
          continue;
        }

        // Busca o registro no banco de dados
        const registro = await ProdSetor.findOne({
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

	await ProdSetor.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Prod Setor de preços(s) ${id} removida(s).`
			});
		} else {
			res.send({
				message: `Prod Setor de preços(s) ${id} nãoo encontrada(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção da(s) Prod Setor de preços(s) " + id
		});
	});
}