const Fornecedor = require('../../models/compra/fornecedor');
const CentroCusto = require('../../models/financeiro/centro_custo');

module.exports.Listar = async filtro => {
    return await Fornecedor.findAll(filtro)
} 

module.exports.Buscar = async id => {
    let fornec = await Fornecedor.Find({ where: { codigo: id }})

    if (!fornec) return null
    
    fornec = fornec.dataValues
    fornec.CentroCusto = await CentroCusto.find({ where: { codigo: fornec.centro_custo }})
}

module.exports.Inserir = async forn => {
    forn.data_cadastro = new Date().toISOString().split('T')
    return await Fornecedor.create(forn)
}

module.exports.Atualizar = async forn => {
    const foundItem = await Fornecedor.findOne({ where: { codigo: forn.codigo } });
		
    if (!foundItem) return null
    
    return await foundItem.update(forn)
        .then(async result => {
            return await result.dataValues;
        })
        .catch(err => {
            throw err
        });
}

module.exports.Excluir = async ids => {
    await Fornecedor.destroy({ where: { codigo: { [Op.in]: ids } }})
        .then(result => {
            return result
        })
        .catch(err => {
            throw err
        })
}