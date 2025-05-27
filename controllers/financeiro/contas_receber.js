const Op = require("sequelize").Op;
const ContasReceber = require("../../models/financeiro/contas_receber");
const Serie = require("../../models/geral/series");
const Cliente = require("../../models/geral/cliente");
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
    let contas_receber = null;
    if (limit == -1) {
      contas_receber = await ContasReceber.findAll({
        where: where,
        order: [[campo, ordem]],
      });
    } else {
      contas_receber = await ContasReceber.findAll({
        where: where,
        offset: offset,
        limit: limit,
        order: [[campo, ordem]],
      });
    }

    // Processamento dos relacionamentos
    if (contas_receber.length > 0) {
      for (let i = 0; i < contas_receber.length; i++) {
        const conta = contas_receber[i];
        
        // Série
        if (conta.serie) {
          let serie = await Serie.findOne({
            where: { codigo: conta.serie },
          });
          if (serie) {
            conta.dataValues.serie = serie.toJSON();
          }
        }
        
        // Cliente (substituindo a lógica de fornecedor)
        if (conta.cliente) {
          let cliente = await Cliente.findOne({
            where: { codigo: conta.cliente },
          });
          if (cliente) {
            conta.dataValues.cliente = cliente.toJSON();
          }
        }
      }
    }

    const contas_receber_count = await ContasReceber.count({ where });
    res.json({ 
      total: contas_receber_count, 
      data: contas_receber 
    });
    
  } catch (error) {
    console.error("Erro ao buscar Contas a Receber:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.read = async function (req, res) {
  console.log(req);
  try {
    const contas_receber = await ContasReceber.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!contas_receber) {
      return res.status(404).json({ message: "Contas a Receber não encontrado." });
    }

    let serie = null;
    if (contas_receber.serie) {
      serie = await Serie.findOne({ where: { codigo: contas_receber.serie } });
    }

    const contas_receberCompleto = {
      ...contas_receber.dataValues,
      serie: serie ? serie.dataValues : null,
    };

    res.json(contas_receberCompleto);
  } catch (error) {
    console.error("Erro ao buscar Contas Receber:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.create = async function (req, res) {
  let data_cadastro = new Date();
  req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];
  const contas_receber = await ContasReceber.create(req.body);
  res.json(contas_receber);
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await ContasReceber.findOne({
    where: { codigo: helper.verificarDecodificarPk(id) },
  });
  if (!foundItem) {
    res.send({
      message: `Contas Receber ${id} não encontrado.`,
    });
  }

  await foundItem
    .update(req.body)
    .then((num) => {
      if (num) {
        res.send({
          message: `Contas Receber ${id} atualizado.`,
        });
      } else {
        res.send({
          message: `Contas Receber ${id} n�o foi encontrado ou algum dado n�o p�de ser alterado!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na atualiza��o do Contas Receber " + id,
      });
    });
};

module.exports.delete = async function (req, res) {
  const id = req.params.id;
  var list_ids = [];

  id.split(",").forEach(function (value) {
    list_ids.push(helper.verificarDecodificarPk(value));
  });
  await ContasReceber.destroy({ where: { codigo: { [Op.in]: list_ids } } })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Contas Receber(s) ${id} removido(s).`,
        });
      } else {
        res.send({
          message: `Contas Receber(s) ${id} não encontrado(s)!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remo��o do(s) Contas Receber(s) " + id,
      });
    });
};
