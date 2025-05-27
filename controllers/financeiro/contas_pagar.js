const Op = require("sequelize").Op;
const ContasPagar = require("../../models/financeiro/contas_pagar");
const Serie = require("../../models/geral/series");
const Fornecedor = require("../../models/compra/fornecedor");
const helper = require("../../utils/helper.util");

module.exports.index = async function (req, res) {
  try {
    if (typeof req.query.offset === "undefined") {
      var offset = 0;
    } else {
      var offset = parseInt(req.query.offset);
    }
    if (typeof req.query.limit === "undefined") {
      var limit = 100;
    } else {
      var limit = parseInt(req.query.limit);
    }

    var campo = "codigo";
    var ordem = "desc";
    if (typeof req.query.ordem !== "undefined") {
      var req_ordem = JSON.parse(req.query.ordem);
      if (typeof req_ordem[0].campo !== "undefined") {
        campo = req_ordem[0].campo;
      }
      if (typeof req_ordem[0].ordem !== "undefined") {
        var ordem = req_ordem[0].ordem;
      }
    }
    
    var where = [];
    if (typeof req.query.texto !== "undefined" && req.query.texto != "") {
      let txt = req.query.texto;
      if (
        ['"', ",", ".", "+", "-", "*"].includes(txt.substring(txt.length - 1)) &&
        !isNaN(parseInt(txt))
      ) {
        where.push({
          [Op.and]: {
            codigo: helper.verificarDecodificarPk(
              txt.substring(0, txt.length - 1)
            ),
          },
        });
      } else {
        where = helper.buscaTexto(txt, ["nome"]);
      }
    }
    if (
      (typeof req.query.data_inicial !== "undefined" &&
        req.query.data_inicial != "") ||
      (typeof req.query.data_final !== "undefined" && req.query.data_final != "")
    ) {
      if (
        typeof req.query.data_inicial !== "undefined" &&
        req.query.data_inicial != ""
      ) {
        where.push({
          [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } },
        });
      }
      if (
        typeof req.query.data_final !== "undefined" &&
        req.query.data_final != ""
      ) {
        where.push({
          [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } },
        });
      }
    }

    // Consulta principal
    let contas_pagar = null;
    if (limit == -1) {
      contas_pagar = await ContasPagar.findAll({
        where: where,
        order: [[campo, ordem]],
      });
    } else {
      contas_pagar = await ContasPagar.findAll({
        where: where,
        offset: offset,
        limit: limit,
        order: [[campo, ordem]],
      });
    }

    // Busca os fornecedores para cada conta
    const contasComFornecedores = await Promise.all(
      contas_pagar.map(async (conta) => {
        const contaJson = conta.toJSON();
        
        if (conta.fornecedor) { 
          const fornecedor = await Fornecedor.findOne({
            where: { codigo: conta.fornecedor }
          });
          contaJson.fornecedor = fornecedor ? fornecedor.toJSON() : null;
        } else {
          contaJson.fornecedor = null;
        }
        
        return contaJson;
      })
    );

    const contas_pagar_count = await ContasPagar.count({ where });
    
    res.json({ 
      total: contas_pagar_count, 
      data: contasComFornecedores 
    });
    
  } catch (error) {
    console.error("Erro ao buscar Contas Pagar:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.read = async function (req, res) {
  try {
    // 1. Busca a conta a pagar
    const contas_pagar = await ContasPagar.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) }
    });

    if (!contas_pagar) {
      return res.status(404).json({ message: "Contas a Pagar não encontrado." });
    }

    // 2. Busca o fornecedor separadamente
    const fornecedor = await Fornecedor.findOne({
      where: { codigo: contas_pagar.fornecedor } // Ajuste o nome do campo conforme sua model
    });

    // 3. Combina os resultados
    const consta_pagarCompleto = {
      ...contas_pagar.toJSON(),
      fornecedor: fornecedor ? fornecedor.toJSON() : null
    };

    res.json(consta_pagarCompleto);
    console.log(consta_pagarCompleto);
  } catch (error) {
    console.error("Erro ao buscar Contas Pagar:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.create = async function (req, res) {
  let data_cadastro = new Date();
  req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];
  const contas_pagar = await ContasPagar.create(req.body);
  res.json(contas_pagar);
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await ContasPagar.findOne({
    where: { codigo: helper.verificarDecodificarPk(id) },
  });
  if (!foundItem) {
    res.send({
      message: `Contas Pagar ${id} não encontrado.`,
    });
  }

  await foundItem
    .update(req.body)
    .then((num) => {
      if (num) {
        res.send({
          message: `Contas Pagar ${id} atualizado.`,
        });
      } else {
        res.send({
          message: `Contas Pagar ${id} n�o foi encontrado ou algum dado n�o p�de ser alterado!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na atualiza��o do Contas Pagar " + id,
      });
    });
};

module.exports.delete = async function (req, res) {
  const id = req.params.id;
  var list_ids = [];

  id.split(",").forEach(function (value) {
    list_ids.push(helper.verificarDecodificarPk(value));
  });
  await ContasPagar.destroy({ where: { codigo: { [Op.in]: list_ids } } })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Contas Pagar(s) ${id} removido(s).`,
        });
      } else {
        res.send({
          message: `Contas Pagar(s) ${id} não encontrado(s)!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remo��o do(s) Contas Pagar(s) " + id,
      });
    });
};
