const Op = require("sequelize").Op;
const CartaoReceber = require("../../models/financeiro/cartao_receber");
const ContasMovimento = require("../../models/financeiro/contas_movimento");
const Cartoes = require("../../models/financeiro/cartoes");
const Cliente = require("../../models/geral/cliente");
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
    if (req.query.filial && req.query.filial !== "") {
      where.filial = req.query.filial;
    }
    if (req.query.baixado && req.query.baixado !== "") {
      where.baixado = req.query.baixado;
    }
    if (req.query.data_inicial || req.query.data_final) {
      where.data_credito = {};
      if (req.query.data_inicial && req.query.data_inicial !== "") {
        where.data_credito[Op.gte] = req.query.data_inicial;
      }
      if (req.query.data_final && req.query.data_final !== "") {
        where.data_credito[Op.lte] = req.query.data_final;
      }
    }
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

    const cartao_receber = await CartaoReceber.findAll(queryOptions);

    if (cartao_receber.length > 0) {
      // Buscar todos os clientes e séries de uma vez
      const clientesCodigos = [...new Set(cartao_receber.map(cartao => cartao.cliente).filter(codigo => codigo))];

      const contasCodigos = [...new Set(cartao_receber.map(cartao => cartao.conta).filter(codigo => codigo))];

      const cartoesCodigos = [...new Set(cartao_receber.map(cartao => cartao.cartao).filter(codigo => codigo))];

      const [clientes, contas, cartoes] = await Promise.all([
        Cliente.findAll({ where: { codigo: clientesCodigos } }),
        ContasMovimento.findAll({ where: { codigo: contasCodigos } }),
        Cartoes.findAll({where: { codigo: cartoesCodigos } })
      ]);

      // Criar mapas para clientes e séries
      const clientesMap = clientes.reduce((map, cliente) => {
        map[cliente.codigo] = cliente.toJSON();
        return map;
      }, {});

      const contasMap = contas.reduce((map, conta) => {
        map[conta.codigo] = conta.toJSON();
        return map;
      }, {});

      const cartoesMap = cartoes.reduce((map, cartoes) => {
        map[cartoes.codigo] = cartoes.toJSON();
        return map;
      },{})

      // Associar clientes e séries às cartao
      cartao_receber.forEach(cartao => {
        if (cartao.cliente) {
          cartao.dataValues.cliente = clientesMap[cartao.cliente];
        }
        if (cartao.conta) {
          cartao.dataValues.conta = contasMap[cartao.conta];
        }
        if (cartao.cartao) {
          cartao.dataValues.cartao = cartoesMap[cartao.cartao];
        }
      });
    }

    const cartao_receber_count = await CartaoReceber.count({ where });

    res.json({
      total: cartao_receber_count,
      data: cartao_receber,
    });
  } catch (error) {
    console.error("Erro ao buscar Cartao a Receber:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.read = async function (req, res) {
  try {
    const cartao_receber = await CartaoReceber.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!cartao_receber) {
      return res
        .status(404)
        .json({ message: "Cartao a Receber não encontrado." });
    }

    let serie = null;
    if (cartao_receber.serie) {
      serie = await Serie.findOne({ where: { codigo: cartao_receber.serie } });
    }

    const cartao_receberCompleto = {
      ...cartao_receber.dataValues,
      serie: serie ? serie.dataValues : null,
    };

    res.json(cartao_receberCompleto);
  } catch (error) {
    console.error("Erro ao buscar Cartao Receber:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.create = async function (req, res) {
  let data_cadastro = new Date();
  req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];
  const cartao_receber = await CartaoReceber.create(req.body);
  res.json(cartao_receber);
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await CartaoReceber.findOne({
    where: { codigo: helper.verificarDecodificarPk(id) },
  });
  if (!foundItem) {
    res.send({
      message: `Cartao Receber ${id} não encontrado.`,
    });
  }

  await foundItem
    .update(req.body)
    .then((num) => {
      if (num) {
        res.send({
          message: `Cartao Receber ${id} atualizado.`,
        });
      } else {
        res.send({
          message: `Cartao Receber ${id} n�o foi encontrado ou algum dado n�o p�de ser alterado!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na atualiza��o do Cartao Receber " + id,
      });
    });
};

module.exports.delete = async function (req, res) {
  const id = req.params.id;
  var list_ids = [];

  id.split(",").forEach(function (value) {
    list_ids.push(helper.verificarDecodificarPk(value));
  });
  await CartaoReceber.destroy({ where: { codigo: { [Op.in]: list_ids } } })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Cartao Receber(s) ${id} removido(s).`,
        });
      } else {
        res.send({
          message: `Cartao Receber(s) ${id} não encontrado(s)!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remo��o do(s) Cartao Receber(s) " + id,
      });
    });
};
