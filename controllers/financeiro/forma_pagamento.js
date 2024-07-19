const Op = require('sequelize').Op;
const FormaPgto = require('../../models/financeiro/forma_pagamento');
const TiporecFpgto = require('../../models/financeiro/tiporec_fpgto');
const helper = require('../../utils/helper.util');
const db_principal = require('../../databases/principal');
const Cliente = require('../../models/geral/cliente');
const ClienteFormaPagamento = require('../../models/geral/cliente_formas_pagamento');

function PrazoMedio(dias_entrada, parcelas, intervalo_parcelas){
    let dias = []
    dias.push(dias_entrada)
    for(let i = 0; i < parcelas-1; i++){
        dias.push(dias[dias.length-1]+intervalo_parcelas)
    }

    return dias.reduce((a,b) => a + b) / parcelas
}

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
	var include = [];
	if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, descricao: { [Op.like]: `%${req.query.texto}%` } } });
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
	if (typeof req.query.cliente !== 'undefined' && req.query.cliente != '') {
		let formas_pagamento_check = await ClienteFormaPagamento.findAll({ where: { cliente_id: req.query.cliente } })
		if (formas_pagamento_check.length > 0)
			include.push({ model: Cliente, as: 'cliente', where: { codigo: req.query.cliente } });
	}

	let forma_pgtos = null;
	if (limit == -1)
		forma_pgtos = await FormaPgto.findAll({ where: where, include: include, subQuery: false, order: [[campo, ordem]] });
	else
		forma_pgtos = await FormaPgto.findAll({ where: where, include: include, subQuery: false, offset: offset, limit: limit, order: [[campo, ordem]] });
	
	const forma_pgtos_count = await FormaPgto.count({ where: where, include: include });
	res.json({ "total": forma_pgtos_count, "data": forma_pgtos });
}

module.exports.read = async function (req, res) {

	if (helper.verificarDecodificarPk(req.params.id) != "") {

		var codigo = helper.verificarDecodificarPk(req.params.id);
		var query = "SELECT CODIGO AS codigo, DESCRICAO AS descricao, DESCONTO AS desconto, ACRESCIMO AS acrescimo, DESC_MAXIMO AS desc_maximo, NUM_PARCELAS AS num_parcelas, INTERVALO AS intervalo, DIAS_ENTRADA as dias_entrada, PRAZO_MEDIO AS prazo_medio, ATIVO AS ativo, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro FROM " + process.env.DB_PREFIX + "_publico.cad_fpgt WHERE CODIGO = '" + codigo + "' LIMIT 1";

		db_principal.query(query, async function (error, data_fpgto) {
			if (error) {
				throw error;
			}
			else {

				if (data_fpgto.length == 0) {
					res.json(null);
				}

				data_fpgto[0].codigo = helper.verificarCodificarPk(codigo);

				var taxas = [];
				var query_taxa = "SELECT rec_fpgto.TIPO_REC AS tipo_receb, rec_fpgto.TAXA AS taxa, rec.NOME AS nome_receb, emp.FILIAL AS cod_filial, emp.NOME_REDUZ AS nome_filial FROM " + process.env.DB_PREFIX + "_publico.tiporec_fpgto AS rec_fpgto " +
					"INNER JOIN " + process.env.DB_PREFIX + "_financeiro.tip_rece AS rec ON rec.CODIGO = rec_fpgto.TIPO_REC " +
					"INNER JOIN " + process.env.DB_PREFIX + "_principal.empresas AS emp ON emp.FILIAL = rec.FILIAL " +
					"WHERE rec_fpgto.FORMA_PGTO = '" + codigo + "'";
				db_principal.query(query_taxa, async function (error, data_taxa) {
					if (error) {
						throw error;
					}
					else {
						for (var i = 0; i < data_taxa.length; i++) {
							var taxa = data_taxa[i];
							taxa.tipo_receb = helper.verificarCodificarPk(taxa.tipo_receb);
							taxa.cod_filial = helper.verificarCodificarPk(taxa.cod_filial);
							taxas.push(taxa);
						}
						data_fpgto[0].taxas = taxas;
						res.json(data_fpgto[0]);
					}
				});
			}
		});

	} else {
		res.json(null);
    }
	
}

module.exports.create = async function (req, res) {
	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];

	const { taxas, ...data } = req.body;
	
	const forma_pgto = await FormaPgto.create(data)
		.then(result => {
			return result;
		})
		.catch(err => {
			res.status(500).send({
				message: err.message
			});
		});
	
	if (forma_pgto != null && taxas !== undefined) {
		for (var i = 0; i < taxas.length; i++) {
			var taxa = taxas[i];
			taxa.tipo_rec = helper.verificarDecodificarPk(taxa.tipo_rec);
			taxa.forma_pgto = helper.verificarDecodificarPk(forma_pgto.codigo);
			await TiporecFpgto.create(taxa);
		}
		res.json(forma_pgto);
	}

}

module.exports.update = async function (req, res) {
	const id = req.params.id;
	
	const { taxas, ...data } = req.body;
	
	const foundItem = await FormaPgto.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Forma de pagamento ${id} não encontrada.`
		});
	}

	if(PrazoMedio(data.dias_entrada, data.num_parcelas, data.intervalo)){
		const forma_pgto = await foundItem.update(data)
			.then(num => {
				if (num) {
					res.send({
						message: `Forma de pagamento ${id} atualizada.`
					});
				} else {
					res.send({
						message: `Forma de pagamento ${id} não foi encontrada ou algum dado não pôde ser alterado!`
					});
				}
			})
			.catch(err => {
				res.status(500).send({
					message: "Erro na atualização da forma de pagamento " + id
				});
			});

		await TiporecFpgto.destroy({ where: { forma_pgto: helper.verificarDecodificarPk(id) } });

		if (forma_pgto && taxas !== undefined) {
			for (var i = 0; i < taxas.length; i++) {
				var taxa = taxas[i];
				taxa.tipo_rec = helper.verificarDecodificarPk(taxa.tipo_rec);
				taxa.forma_pgto = hashids.decode(id);
				await TiporecFpgto.create(taxa);
			}
			res.json(forma_pgto);
		}
	}else{
		res.send({
			message: `Prazo Médio inválido`
		});
	}
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});
	await FormaPgto.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Forma(s) de pagamento ${id} removido(s).`
				});
			} else {
				res.send({
					message: `Forma(s) de pagamento ${id} n�o encontrado(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remo��o da(s) forma(s) de pagamento " + id
			});
		});

	await TiporecFpgto.destroy({ where: { forma_pgto: { [Op.in]: list_ids } } });
}