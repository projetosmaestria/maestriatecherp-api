const Op = require("sequelize").Op;
const Cartoes = require("../../models/financeiro/cartoes");
const ContasMovimento = require("../../models/financeiro/contas_movimento");
const helper = require("../../utils/helper.util");

module.exports.index = async function (req, res) {
  try {
    const offset = typeof req.query.offset === "undefined" ? 0 : parseInt(req.query.offset);
    const limit = typeof req.query.limit === "undefined" ? 100 : parseInt(req.query.limit);
    let campo = "codigo";
    let ordem = "desc";

    if (typeof req.query.ordem !== "undefined") {
      const req_ordem = JSON.parse(req.query.ordem);
      if (req_ordem[0].campo) campo = req_ordem[0].campo;
      if (req_ordem[0].ordem) ordem = req_ordem[0].ordem;
    }

    const where = {};

    if (typeof req.query.texto !== "undefined" && req.query.texto != "") {
      let txt = req.query.texto;
      if (['"', ",", ".", "+", "-", "*"].includes(txt.substring(txt.length - 1))) {
        where.codigo = helper.verificarDecodificarPk(txt.substring(0, txt.length - 1));
      } else {
        Object.assign(where, helper.buscaTexto(txt, ["nome"]));
      }
    }

    const queryOptions = {
      where: where,
      order: [[campo, ordem]]
    };

    if (limit !== -1) {
      queryOptions.offset = offset;
      queryOptions.limit = limit;
    }

    const cartoes = await Cartoes.findAll(queryOptions);

    if (cartoes.length > 0) {

      const contasCodigos = [...new Set(cartoes.map(cartao => cartao.conta).filter(codigo => codigo))];

      const [contas] = await Promise.all([
        ContasMovimento.findAll({ where: { codigo: contasCodigos } })
      ]);

      const contasMap = contas.reduce((map, conta) => {
        map[conta.codigo] = conta.toJSON();
        return map;
      }, {});

      cartoes.forEach(cartao => {
        if (cartao.conta) {
          cartao.dataValues.conta = contasMap[cartao.conta];
        }
      });
    }

    const cartoes_count = await Cartoes.count({ where });

    res.json({
      total: cartoes_count,
      data: cartoes,
    });
  } catch (error) {
    console.error("Erro ao buscar Cartao a Receber:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};



module.exports.read = async function (req, res) {
  try {
    const cartoes = await Cartoes.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!cartoes) {
      return res
        .status(404)
        .json({ message: "Cartao a Receber não encontrado." });
    }

    const cartoesCompleto = {
      ...cartoes.dataValues
    };

    res.json(cartoesCompleto);
  } catch (error) {
    console.error("Erro ao buscar Cartoes:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.create = async function (req, res) {
  let data_cadastro = new Date();
  req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];
  const cartoes = await Cartoes.create(req.body);
  res.json(cartoes);
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await Cartoes.findOne({
    where: { codigo: helper.verificarDecodificarPk(id) },
  });
  if (!foundItem) {
    res.send({
      message: `Cartoes ${id} não encontrado.`,
    });
  }

  await foundItem
    .update(req.body)
    .then((num) => {
      if (num) {
        res.send({
          message: `Cartoes ${id} atualizado.`,
        });
      } else {
        res.send({
          message: `Cartoes ${id} n�o foi encontrado ou algum dado n�o p�de ser alterado!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na atualiza��o do Cartoes " + id,
      });
    });
};

module.exports.delete = async function (req, res) {
  const id = req.params.id;
  var list_ids = [];

  id.split(",").forEach(function (value) {
    list_ids.push(helper.verificarDecodificarPk(value));
  });
  await Cartoes.destroy({ where: { codigo: { [Op.in]: list_ids } } })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Cartoes(s) ${id} removido(s).`,
        });
      } else {
        res.send({
          message: `Cartoes(s) ${id} não encontrado(s)!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remo��o do(s) Cartoes(s) " + id,
      });
    });
};
