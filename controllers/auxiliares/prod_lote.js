const Op = require('sequelize').Op;
const ProdLote = require('../../models/auxiliares/prod_lote');
const DescProd = require('../../models/compra/produto');
const helper = require('../../utils/helper.util');

module.exports.findByProduto = async function(req, res) {
    try {
        const { produto } = req.params;

        if (!produto) {
            return res.status(400).json({ 
                success: false,
                message: "Parâmetro 'produto' é obrigatório",
                data: []
            });
        }

        const registrosProduto = await ProdLote.findAll({
            where: {
                produto: parseInt(produto),
            },
            raw: true
        });

        if (!registrosProduto || registrosProduto.length === 0) {
            return res.status(404).json({ 
                success: false,
                message: "Nenhum lote encontrado para este produto",
                data: []
            });
        }

        // Obter apenas os códigos dos lotes únicos
        const lotesIds = [...new Set(registrosProduto.map(item => item.lote))];

        res.json({
            success: true,
            message: "Lotes encontrados para o produto",
            data: lotesIds
        });

    } catch (error) {
        console.error("Erro ao buscar lotes por produto:", error);
        res.status(500).json({
            success: false,
            message: "Erro no servidor",
            error: error.message,
            data: []
        });
    }
};

module.exports.findByLote = async function(req, res) {
    try {
        const { lote } = req.params;

        if (!lote) {
            return res.status(400).json({ 
                success: false,
                message: "Parâmetro 'lote' é obrigatório",
                data: []
            });
        }

        const registrosLote = await ProdLote.findAll({
            where: {
                lote: parseInt(lote),
            },
            raw: true
        });

        if (!registrosLote || registrosLote.length === 0) {
            return res.status(404).json({ 
                success: false,
                message: "Nenhum produto encontrado para este lote",
                data: []
            });
        }

        const resultados = await Promise.all(registrosLote.map(async (registro) => {
            const descricaoProduto = await DescProd.findOne({
                where: {
                    codigo: registro.produto
                },
                raw: true
            });

            return {
                ...registro,
                produto: descricaoProduto || null,
            };
        }));

        res.json({
            success: true,
            message: "Produtos do lote encontrados",
            data: resultados
        });

    } catch (error) {
        console.error("Erro ao buscar produtos do lote:", error);
        res.status(500).json({
            success: false,
            message: "Erro no servidor",
            error: error.message,
            data: []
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

	let prod_lote = null;
	let order_obj = [[campo, ordem]];
	if (campo.includes("empresa.")) {
		campo = campo.split(".")[1];
		order_obj = [[Empresa, campo, ordem]];
    }
	if (limit == -1)
		prod_lote = await ProdLote.findAll({ where: where, order: order_obj });
	else
    prod_lote = await ProdLote.findAll({ where: where, offset: offset, limit: limit, order: order_obj});

	const prod_lote_count = await ProdLote.count({ where });
	res.json({ "total": prod_lote_count, "data": prod_lote });
}

module.exports.read = async function(req, res) {
    const prod_lote = await ProdLote.findOne({ 
        where: { 
            codigo: helper.verificarDecodificarPk(req.params.id) 
        },
        raw: true
    });

    if (!prod_lote) {
        return res.status(404).json({
            success: false,
            message: "Registro não encontrado"
        });
    }

    res.json({
        success: true,
        data: prod_lote
    });
}

module.exports.create = async function(req, res) {
  try {
    // Verifica se é um array (criação em lote)
    if (Array.isArray(req.body)) {
      const created = await ProdLote.bulkCreate(req.body, { returning: true });
      return res.status(201).json({
        success: true,
        data: created,
        message: "Registros criados com sucesso"
      });
    } 
    else {
      const prod_lote = await ProdLote.create(req.body);
      return res.status(201).json({
        success: true,
        data: prod_lote,
        message: "Registro criado com sucesso"
      });
    }
  } catch (error) {
    console.error("Erro ao criar registro:", error);
    return res.status(500).json({
      success: false,
      message: "Erro ao criar registro",
      error: error.message
    });
  }
}

module.exports.update = async function (req, res) {
    try {
        // Verificar se é uma atualização em lote (array) ou única (objeto)
        const isBulkUpdate = Array.isArray(req.body);
        
        if (isBulkUpdate) {
            // ATUALIZAÇÃO EM LOTE
            const updates = req.body;
            
            if (!updates || updates.length === 0) {
                return res.status(400).send({
                    message: "Nenhum dado fornecido para atualização em lote."
                });
            }

            const results = [];
            const errors = [];

            // Processar cada atualização
            for (const updateData of updates) {
                try {
                    if (!updateData.codigo) {
                        errors.push({
                            item: updateData,
                            error: "Código do item não fornecido"
                        });
                        continue;
                    }

                    const foundItem = await ProdLote.findOne({ 
                        where: { codigo: helper.verificarDecodificarPk(updateData.codigo) } 
                    });

                    if (!foundItem) {
                        errors.push({
                            item: updateData,
                            error: `Produto do Lote ${updateData.codigo} não encontrado.`
                        });
                        continue;
                    }

                    // Remover o campo codigo do updateData para evitar tentativa de atualizar a PK
                    const { codigo, ...updateFields } = updateData;

                    await foundItem.update(updateFields);
                    
                    results.push({
                        codigo: updateData.codigo,
                        message: `Produto do Lote ${updateData.codigo} atualizado com sucesso.`
                    });

                } catch (error) {
                    errors.push({
                        item: updateData,
                        error: `Erro ao atualizar Produto do Lote ${updateData.codigo}: ${error.message}`
                    });
                }
            }

            // Retornar resposta com resultados e erros
            return res.send({
                success: true,
                total: updates.length,
                updated: results.length,
                failed: errors.length,
                results: results,
                errors: errors
            });

        } else {
            // ATUALIZAÇÃO ÚNICA (código original)
            const id = req.params.id;

            const foundItem = await ProdLote.findOne({ 
                where: { codigo: helper.verificarDecodificarPk(id) } 
            });
            
            if (!foundItem) {
                return res.status(404).send({
                    message: `Produto do Lote ${id} não encontrado.`
                });
            }

            await foundItem.update(req.body)
                .then(num => {
                    if (num) {
                        res.send({
                            message: `Produto do Lote ${id} atualizado com sucesso.`
                        });
                    } else {
                        res.status(404).send({
                            message: `Produto do Lote ${id} não foi encontrado.`
                        });
                    }
                })
                .catch(err => {
                    res.status(500).send({
                        message: `Erro na atualização do Produto do Lote ${id}: ${err.message}`
                    });
                });
        }

    } catch (error) {
        console.error("Erro geral no processo de atualização:", error);
        res.status(500).send({
            message: "Erro interno no servidor durante a atualização."
        });
    }
};

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];
	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await ProdLote.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Produto do Lote ${id} removida(s).`
			});
		} else {
			res.send({
				message: `Produto do Lote ${id} nãoo encontrada(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção da(s) Produto do Lote " + id
		});
	});
}