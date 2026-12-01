const Integracao = require('../../models/integracao/wapstore/integracao');
const SetorEstoq = require('../../models/integracao/wapstore/setor_estoq');

module.exports.list = async function (params) {
	
	var where = [];
	
	if (typeof params.ativo !== 'undefined' && params.ativo != '') {
		where.push({ ativo: `${params.ativo}` });
	}
	
	return await Integracao.findAll({ where: where, include: [{ model: SetorEstoq, as: 'setor_estoq' }] });
}