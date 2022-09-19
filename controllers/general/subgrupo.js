const Op = require('Sequelize').Op;
//const Grupo = require('../../models/general/grupo');
const Subgrupo = require('../../models/general/subgrupo');
const db_principal = require('../../databases/principal');
require('../../models/general/subgrupo_assoc');

module.exports.index = async (req, res) => {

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

	var campo = "s.codigo";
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
	let sql_where = '';
	let sql_param = [];
	if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
		sql_where += "AND (s.codigo LIKE '%?%' OR s.descricao LIKE '%?%')";
		sql_param.push(req.query.texto);
		sql_param.push(req.query.texto);

		where.push({ [Op.or]: { codigo: { [Op.like]: `%${req.query.texto}%` }, descricao: { [Op.like]: `%${req.query.texto}%` } } });
	}
	if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
		sql_where += "AND s.ativo = '?'";
		sql_param.push(req.query.ativo);

		where.push({ ativo: `${req.query.ativo}` });
	}

	let sql  = "SELECT s.id, s.codigo, g.nome grupo, s.descricao nome, s.ativo ";
		sql += "FROM zangraf_xkey_publico.subgrupos s JOIN zangraf_xkey_publico.cad_pgru g ON g.codigo = s.cod_grupo ";
		sql += "WHERE 1=1 "+sql_where+" ";
		if (limit != -1){
			sql += "LIMIT "+offset+","+limit+" ";
		}
		sql += "ORDER BY "+campo+" "+ordem
	
	console.log(sql);

	db_principal.query(sql, sql_param, async (error, data) => {
		if(error){
			console.log(error);
			res.status(500);
		}
			

		const subgrupos_count = await Subgrupo.count({ where });
		res.json({ "total": subgrupos_count, "data": data });
	});

	// let subgrupos = null;
	// if (limit == -1){
	// 	subgrupos = await Subgrupo.findAll({ where: where, order: [[campo, ordem]] }, { include: Grupo });
	// }else{
	// 	subgrupos = await Subgrupo.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] }, { include: Grupo });
	// }

	// // for(let i = 0; i , subgrupos.length; i++){
	// // 	if(subgrupos[i] != undefined){
	// // 		const g = await Grupo.findByPk(subgrupos[i].dataValues.cod_grupo);
	// // 		subgrupos[i].dataValues.nome_grupo = g.dataValues.nome;
	// // 	}
	// // }
	// //const subgrupos = await Subgrupo.findAll({ offset: offset, limit: limit });
	

	// const subgrupos_count = await Subgrupo.count({ where });
	// res.json({ "total": subgrupos_count, "data": subgrupos });
};

module.exports.read = async (req, res) => {
	const subgrupo = await Subgrupo.findByPk(req.params.id);
	res.json(subgrupo);
};

module.exports.update = async (req, res) => {
	const id = req.params.id;

	await Subgrupo.update(req.body, {
		where: { ID: id }
	})
		.then(num => {
			if (num == 1) {
				res.send({
					message: `Subgrupo ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Subgrupo ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do subgrupo " + id
			});
		});

};

module.exports.create = async (req, res) => {
	const subgrupo = await Subgrupo.create(req.body)
		.then(function (item) {
			res.json(item);
		})
		.catch(function (err) {
			res.status(400).json({ message: err.message });
		});
	
};

module.exports.delete = async (req, res) => {
	const id = req.params.id;
	await Subgrupo.destroy({ where: { codigo: { [Op.in]: id.split(',') } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Subgrupo(s) ${id} removido(s).`
			});
		} else {
			res.send({
				message: `Subgrupo(s) ${id} não encontrado(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção do(s) subgrupo(s) " + id
		});
	});
};
