const Op = require("sequelize").Op;
const Lote_montagem = require("../../models/compra/lote_montagem");
const Colaborador = require("../../models/vendas/colaborador");
const helper = require("../../utils/helper.util");

module.exports.index = async function (req, res) {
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
    where.push({
      [Op.or]: {
        id: {
          [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%`,
        },
        descricao: { [Op.like]: `%${req.query.texto}%` },
      },
    });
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
        [Op.and]: { data_abertura: { [Op.gte]: `${req.query.data_inicial}` } },
      });
    }
    if (
      typeof req.query.data_final !== "undefined" &&
      req.query.data_final != ""
    ) {
      where.push({
        [Op.and]: { data_abertura: { [Op.lte]: `${req.query.data_final}` } },
      });
    }
  }
  if (typeof req.query.ativo !== "undefined" && req.query.ativo != "") {
    if (req.query.ativo == "S") req.query.ativo = -1;
    else if (req.query.ativo == "N") req.query.ativo = 0;
    where.push({ ativo: `${req.query.ativo}` });
  }

  let lote_montagem = null;
  if (limit == -1)
    lote_montagem = await Lote_montagem.findAll({
      where: where,
      order: [[campo, ordem]],
    });
  else
    lote_montagem = await Lote_montagem.findAll({
      where: where,
      offset: offset,
      limit: limit,
      order: [[campo, ordem]],
    });

  if (lote_montagem.length > 0) {
    for (let i = 0; i < lote_montagem.length; i++) {
      if (lote_montagem[i].usuario) {
        let usuario = await Colaborador.findOne({
          where: { codigo: lote_montagem[i].usuario },
        });
        if (usuario) {
          lote_montagem[i].dataValues.usuario = usuario.dataValues;
        }
      }
    }
  }

  const lote_montagem_count = await Lote_montagem.count({ where });
  res.json({ total: lote_montagem_count, data: lote_montagem });
};

module.exports.read = async function (req, res) {
  const lote_montagem = await Lote_montagem.findOne({
    where: { codigo: helper.verificarDecodificarPk(req.params.id) },
  });
  res.json(lote_montagem);
};

module.exports.create = async function (req, res) {
  let data_cadastro = new Date();
  req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];
  const lote_montagem = await Lote_montagem.create(req.body);
  res.json(lote_montagem);
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await Lote_montagem.findOne({
    where: { codigo: helper.verificarDecodificarPk(id) },
  });
  if (!foundItem) {
    res.send({
      message: `Lote de Montagem ${id} não encontrado.`,
    });
  }
  await foundItem
    .update(req.body)
    .then((num) => {
      if (num) {
        res.send({
          message: `Lote de Montagem ${id} atualizado.`,
        });
      } else {
        res.send({
          message: `Lote de Montagem ${id} não foi encontrado ou algum dado não pôde ser alterado!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na atualização do Lote de Montagem " + id,
      });
    });
};

module.exports.delete = async function (req, res) {
  const id = req.params.id;
  var list_ids = [];
  id.split(",").forEach(function (value) {
    list_ids.push(helper.verificarDecodificarPk(value));
  });
  await Lote_montagem.destroy({ where: { codigo: { [Op.in]: list_ids } } })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Lote de Montagen(s) ${id} removido(s).`,
        });
      } else {
        res.send({
          message: `Lote de Montagen(s) ${id} nãoo encontrado(s)!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remoção do(s) Lote de Montagen(s) " + id,
      });
    });
};
