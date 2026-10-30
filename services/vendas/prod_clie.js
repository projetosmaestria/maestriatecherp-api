const Op = require("sequelize").Op;
const ProdClie = require("../../models/vendas/prod_clie");
const helper = require("../../utils/helper.util");
const db_publico = require("../../databases/sq_publico");
const bancoEmpresa = require('../../utils/banco_empresa');

module.exports.list = async function (params) {
  try {
    var where = [];
    if (typeof params.texto !== "undefined" && params.texto != "") {
      let txt = params.texto;
      if (
        ['"', ",", ".", "+", "-", "*"].includes(
          txt.substring(txt.length - 1)
        ) &&
        !isNaN(parseInt(txt))
      ) {
        where.push({
          [Op.and]: {
            id: helper.verificarDecodificarPk(
              txt.substring(0, txt.length - 1)
            ),
          },
        });
      } else {
        // Busca pela descrição, patrimônio, série ou modelo
        where = helper.buscaTexto(txt, ["descricao", "patrimonio", "serie", "modelo"]);
      }
      //where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, id_interna: { [Op.like]: `%${params.texto}%` }, cod_externo: { [Op.like]: `%${params.texto}%` } } });
    }

    if (typeof params.cliente !== "undefined" && params.cliente != "") {
      where.push({ cliente: `${params.cliente}` });
    }

    let prod_clie = await ProdClie.findAll(
      helper.criaCondicaoLista(params, where)
    );

    for (let i = 0; i < prod_clie.length; i++) {
      prod_clie[i] = prod_clie[i].dataValues;
    }

    return prod_clie;
  } catch (erro) {
    throw erro;
  }
};

module.exports.details = async function (params) {
  try {
    let prod_clie = await ProdClie.findOne({
      where: { id: params.id },
    });
    if (prod_clie != null) prod_clie = prod_clie.dataValues;

    return prod_clie;
  } catch (erro) {
    throw erro;
  }
};

module.exports.create = async function (prod_clie) {
  try {
        var query =
            "SELECT `AUTO_INCREMENT` FROM  INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = '" +
            bancoEmpresa.prefixo() +
            "_publico" +
            "' AND TABLE_NAME = 'prod_clie'";
        let pc = await db_publico.query(query);

        pc = pc[0];

        prod_clie.codigo = pc[0].AUTO_INCREMENT;
        prod_clie.sincronizado = 0;
      
      const prodClieSalvo = await ProdClie.create(prod_clie)
          .then(async result => {
              return await result.dataValues;
          })
          .catch(err => {
              console.log(err)
              throw err
          });
      
        return await this.details(prodClieSalvo);
  } catch (erro) {
        throw erro;
  }
};

module.exports.update = async function (prod_clie) {
  try {
    const foundItem = await ProdClie.findOne({
      where: { codigo: prod_clie.codigo },
    });

    if (!foundItem) {
      throw `Tipo de Ordem de Serviço ${id} não encontrado.`;
    }

    return await foundItem
      .update(prod_clie)
      .then(async (result) => {
        return await result.dataValues;
      })
      .catch((err) => {
        throw err;
      });
  } catch (erro) {
    throw erro;
  }
};

module.exports.delete = async function (ids) {
  try {
    await ProdClie.destroy({ where: { codigo: { [Op.in]: ids } } })
      .then((result) => {
        return result;
      })
      .catch((err) => {
        throw err;
      });
  } catch (erro) {
    throw erro;
  }
};
