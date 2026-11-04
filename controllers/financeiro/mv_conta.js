const Op = require("sequelize").Op;
const mvConta = require("../../models/financeiro/mv_conta");
const helper = require("../../utils/helper.util");
const contasAcesso = require("../../services/financeiro/contas_acesso");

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

    // Só lançamentos das contas liberadas ao usuário (Contas do colaborador; supervisor: todas)
    const contasLiberadas = await contasAcesso.where(req, "conta");
    if (Object.keys(contasLiberadas).length) where = [...(Array.isArray(where) ? where : [where]), contasLiberadas];

    // Consulta principal
    let mv_conta = null;
    if (limit == -1) {
      mv_conta = await mvConta.findAll({
        where: where,
        order: [[campo, ordem]],
      });
    } else {
      mv_conta = await mvConta.findAll({
        where: where,
        offset: offset,
        limit: limit,
        order: [[campo, ordem]],
      });
    }

    const mv_conta_count = await mvConta.count({ where });
    res.json({ 
      total: mv_conta_count, 
      data: mv_conta 
    });
    
  } catch (error) {
    console.error("Erro ao buscar Contas a Receber:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.read = async function (req, res) {
  console.log(req);
  try {
    const mv_conta = await mvConta.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!mv_conta || !(await contasAcesso.liberada(req, mv_conta.conta))) {
      return res.status(404).json({ message: "Lançamento não encontrado." });
    }

    const mv_contaCompleto = {
      ...mv_conta.dataValues,
      serie: serie ? serie.dataValues : null,
    };

    res.json(mv_contaCompleto);
  } catch (error) {
    console.error("Erro ao buscar Contas Receber:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.create = async function (req, res) {
  let data_cadastro = new Date();
  req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];
  const mv_conta = await mvConta.create(req.body);
  res.json(mv_conta);
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await mvConta.findOne({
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
  // Lançamento de uma baixa não sai por aqui: o estorno da baixa (services/financeiro/baixa/) tira o lançamento,
  // o vínculo e o saldo juntos e devolve o título para em aberto
  const baixa = require("../../services/financeiro/baixa");
  const vinculados = await baixa.banco.consultar(`SELECT DISTINCT MVTO_CONTA AS lancamento FROM ${baixa.banco.FIN()}.contas_mvtos WHERE MVTO_CONTA IN (:ids)`, { ids: list_ids.length ? list_ids : [0] }); // baixas-somente-leitura
  if (vinculados.length) {
    return res.status(409).json({ message: `Lançamento(s) de baixa de título: ${vinculados.map((v) => v.lancamento).join(", ")}. Estorne a baixa do título em vez de excluir o lançamento.` });
  }
  await mvConta.destroy({ where: { codigo: { [Op.in]: list_ids } } })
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
