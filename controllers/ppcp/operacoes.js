const Op = require('sequelize').Op;
const Operacoes = require('../../models/ppcp/operacoes');
const ItemOperacao = require('../../models/ppcp/itemoperacao');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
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
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` } } });
	}
	if (typeof req.query.cod_produto !== 'undefined' && req.query.cod_produto != '') {
		where.push({ cod_produto: helper.verificarDecodificarPk(req.query.cod_produto) });
	}

	let operacoes = null;
	if (limit == -1)
		operacoes = await Operacoes.findAll({ where: where, order: [[campo, ordem]] });
	else
		operacoes = await Operacoes.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	res.json({ "data": operacoes });
}

module.exports.read = async function (req, res) {
    const operacao = await Operacoes.findOne({
        where: { codigo: helper.verificarDecodificarPk(req.params.id) }
    });
    res.json(operacao);
};

module.exports.create = async function (req, res) {
	if (req.body.cod_produto) {
		req.body.cod_produto = helper.verificarDecodificarPk(req.body.cod_produto);
	}
	const operacao = await Operacoes.create(req.body);
	res.json(operacao);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await Operacoes.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Operação ${id} não encontrada.`
		});
	}
	if (req.body.cod_produto) {
		req.body.cod_produto = helper.verificarDecodificarPk(req.body.cod_produto);
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Operação ${id} atualizada.`
				});
			} else {
				res.send({
					message: `Operação ${id} não foi encontrada ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização da operação " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await Operacoes.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Operação(ões) ${id} removida(s).`
				});
			} else {
				res.send({
					message: `Operação(ões) ${id} não encontrada(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remoção da(s) operação(ões) " + id
			});
		});
}

module.exports.salvarRoteiroEItens = async function(produtoId, etapas) {
    if (!etapas || !Array.isArray(etapas) || etapas.length === 0) {
        return;
    }
    
    // Busca se já existe um roteiro para o produto no setor padrão
    let operacaoItem = await Operacoes.findOne({
        where: {
            cod_produto: produtoId,
            roteiro: 1,
            setor: 1
        }
    });

    if (operacaoItem) {
        const dec_op_item_id = helper.verificarDecodificarPk(operacaoItem.codigo);
        await ItemOperacao.destroy({
            where: {
                operacao: dec_op_item_id
            }
        });
    } else {
        operacaoItem = await Operacoes.create({
            cod_produto: produtoId,
            roteiro: 1,
            setor: 1
        });
    }

    const operacaoItemId = helper.verificarDecodificarPk(operacaoItem.codigo);

    for (const etapa of etapas) {
        if (etapa) {
            let descricao = '';
            let cod_celula_ter = 1;

            if (typeof etapa === 'object') {
                descricao = (etapa.name || '').trim();
                cod_celula_ter = parseInt(etapa.cod_celula_ter, 10) || 1;
                
                // Valida se o formato do nome ainda contém o código no início
                const match = descricao.match(/^([0-9]+)\s*-\s*(.*)$/);
                if (match) {
                    const codExtraido = parseInt(match[1].trim(), 10);
                    if (!isNaN(codExtraido)) {
                        cod_celula_ter = codExtraido;
                    }
                    descricao = match[2].trim();
                }
            } else if (typeof etapa === 'string' && etapa.trim() !== '') {
                descricao = etapa.trim();
                const match = descricao.match(/^([0-9]+)\s*-\s*(.*)$/);
                if (match) {
                    const codExtraido = parseInt(match[1].trim(), 10);
                    if (!isNaN(codExtraido)) {
                        cod_celula_ter = codExtraido;
                    }
                    descricao = match[2].trim();
                }
            }

            if (descricao !== '') {
                await ItemOperacao.create({
                    operacao: operacaoItemId,
                    descricao: descricao,
                    tempo_prev: '00:01:00',
                    cod_recurso: 1,
                    cod_celula_ter: cod_celula_ter,
                    ferramenta: 0
                });
            }
        }
    }
};
