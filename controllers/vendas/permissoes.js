const Permissoes = require('../../models/vendas/permissoes');
const Colaborador = require('../../models/vendas/colaborador');
const PermissoesGrupoUsuario = require('../../models/vendas/permissoes_grupo_usuario');
const Hashids = require("hashids/cjs");
const hashids = new Hashids(process.env.SECRET, 30);

module.exports.index = async (req, res)=>{
    const colaborador = await Colaborador.findOne({where: {id: hashids.decode(req.params.id)}});
    if(colaborador){
        const permissoes = await Permissoes.findAll({where: {colaborador: hashids.decode(colaborador.codigo)}});
        res.json(permissoes);
    }else{
        res.status(401).send('Colaborador não encontrado');
    }
}

module.exports.importar = async (req, res) => {
    const colaborador = await Colaborador.findOne({where: {id: hashids.decode(req.params.id)}});
    const perm_grupo = await PermissoesGrupoUsuario.findAll({where: {grupo_usuario_id: colaborador.grupo_usuario_id}});

    await Permissoes.destroy({where: {vendedor: hashids.decode(colaborador.codigo)}})

    if(colaborador){
        perm_grupo.map(perm=>{
            Permissoes.create({
                colaborador: hashids.decode(colaborador.codigo),
                operacoes: perm.operacoes
            });
        });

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
	await Permissoes.destroy({ where: { codigo: { [Op.in]: id.split(',') } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Permissão(ões) ${id} removida(s).`
			});
		} else {
			res.send({
				message: `Permissão(ões) ${id} nãoo encontrada(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção da(s) permissão(ões) " + id
		});
	});
}