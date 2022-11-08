const Principal = require('../../databases/sq_principal');
const { QueryTypes } = require('sequelize');
const Permissoes = require('../../models/vendas/permissoes');
const Colaborador = require('../../models/vendas/colaborador');
const PermissoesGrupoUsuario = require('../../models/vendas/permissoes_grupo_usuario');
const helper = require('../../utils/helper.util');

module.exports.index = async (req, res)=>{
    const colaborador = await Colaborador.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id)}});
    
    if(colaborador){
        const permissoes = await Permissoes.findAll({where: {colaborador: helper.verificarDecodificarPk(colaborador.codigo)}});
        res.json(permissoes);
    }else{
        res.status(401).send('Colaborador não encontrado');
    }
}

module.exports.importar = async (req, res) => {
    const colaborador = await Colaborador.findOne({where: {codigo: helper.verificarDecodificarPk(req.params.id)}});
    const perm_grupo = await PermissoesGrupoUsuario.findAll({where: {grupo_usuario_id: colaborador.grupo_usuario_id}});
    
    await Permissoes.destroy({where: {vendedor: helper.verificarDecodificarPk(colaborador.codigo)}})

    if(colaborador){
        let bulk_permissoes = [];
        let cod_colab = helper.verificarDecodificarPk(colaborador.codigo)
        perm_grupo.map(perm=>{
            bulk_permissoes.push({
                colaborador: cod_colab,
                operacoes: perm.operacoes
            });
            // Permissoes.create({
            //     colaborador: helper.verificarDecodificarPk(colaborador.codigo),
            //     operacoes: perm.operacoes
            // });
        });

        Permissoes.bulkCreate(bulk_permissoes);

        res.send('Permissões importadas com sucesso');
    }else{
        res.status(401).send('Colaborador não encontrado');
    }
}

module.exports.create = async (req, res) => {
    const permissao = await Permissoes.create(req.body);
	res.json(permissao);
}

module.exports.delete = async (req, res) => {
    const id = req.params.id;
    var list_ids = [];

    id.split(',').forEach(function (value) {
        list_ids.push(helper.verificarDecodificarPk(value));
    });
    await Permissoes.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Permissão(ões) ${id} removida(s).`
			});
		} else {
			res.send({
				message: `Permissão(ões) ${id} não encontrada(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção da(s) permissão(ões) " + id
		});
	});
}

module.exports.modulos = async (req, res) => {
    const sql = `SELECT m.* FROM permissoes p
                JOIN permissoes_item i ON (i.opcao = p.opcoes AND i.tipo != 'menu') OR (p.opcoes LIKE concat(i.opcao, '%') AND i.tipo = 'menu')
                JOIN permissoes_modulo m ON m.id = i.modulo_id
                WHERE p.vendedor = :usuario GROUP BY m.id`;
    const result = await Principal.query(sql, { replacements: { usuario: req.userId }, type: QueryTypes.SELECT });

    res.json(result);
}

module.exports.itens = async (req, res) => {
    const sql = `SELECT i.* FROM permissoes p
                JOIN permissoes_item i ON (i.opcao = p.opcoes AND i.tipo != 'menu') OR (p.opcoes LIKE concat(i.opcao, '%') AND i.tipo = 'menu')
                WHERE p.vendedor = :usuario AND i.modulo_id = :modulo
                GROUP BY i.id`;
    const result = await Principal.query(sql, { replacements: { usuario: req.userId, modulo: req.params.modulo }, type: QueryTypes.SELECT });

    res.json(result);
}