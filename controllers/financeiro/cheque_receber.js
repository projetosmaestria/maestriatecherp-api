const Op = require("sequelize").Op;
const ChequeReceber = require("../../models/financeiro/cheque_receber");
const Cliente = require("../../models/geral/cliente");
const Serie = require("../../models/vendas/serie"); // Adicionado: Importação do modelo Serie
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
    if (req.query.data_pgto) {
      where.data_pgto = req.query.data_pgto;
    }
    if (req.query.valor_pago) {
      where.valor_pago = req.query.valor_pago;
    }
    if (req.query.filial && req.query.filial !== "") {
      where.filial = req.query.filial;
    }
    if (req.query.projeto && req.query.projeto !== "") {
      where.id_projeto = req.query.projeto;
    }
    if (req.query.agrup_destino && req.query.agrup_destino !== "") {
      where.agrup_destino = req.query.agrup_destino;
    }
    if (req.query.cartorio && req.query.cartorio !== "") {
      where.cartorio = req.query.cartorio;
    }
    if (req.query.caucao && req.query.caucao !== "") {
      where.caucao = req.query.caucao;
    }
    if (req.query.data_inicial || req.query.data_final) {
      where.vencimento = {};
      if (req.query.data_inicial && req.query.data_inicial !== "") {
        where.vencimento[Op.gte] = req.query.data_inicial;
      }
      if (req.query.data_final && req.query.data_final !== "") {
        where.vencimento[Op.lte] = req.query.data_final;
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

    const cheque_receber = await ChequeReceber.findAll(queryOptions);

    if (cheque_receber.length > 0) {
      // Buscar todos os clientes e séries de uma vez
      const clientesCodigos = [...new Set(cheque_receber.map(conta => conta.cliente).filter(codigo => codigo))];
      const seriesCodigos = [...new Set(cheque_receber.map(conta => conta.serie).filter(codigo => codigo))];

      const [clientes, series] = await Promise.all([
        Cliente.findAll({ where: { codigo: clientesCodigos } }),
        Serie.findAll({ where: { codigo: seriesCodigos } }), // Busca as séries no banco
      ]);

      // Criar mapas para clientes e séries
      const clientesMap = clientes.reduce((map, cliente) => {
        map[cliente.codigo] = cliente.toJSON();
        return map;
      }, {});

      const seriesMap = series.reduce((map, serie) => {
        map[serie.codigo] = serie.toJSON();
        return map;
      }, {});

      // Associar clientes e séries às cheques
      cheque_receber.forEach(conta => {
        if (conta.cliente) {
          conta.dataValues.cliente = clientesMap[conta.cliente];
        }
        if (conta.serie) {
          conta.dataValues.serie = seriesMap[conta.serie];
        }
      });
    }

    const cheque_receber_count = await ChequeReceber.count({ where });

    res.json({
      total: cheque_receber_count,
      data: cheque_receber,
    });
  } catch (error) {
    console.error("Erro ao buscar Cheque a Receber:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.read = async function (req, res) {
  try {
    const cheque_receber = await ChequeReceber.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!cheque_receber) {
      return res
        .status(404)
        .json({ message: "Cheque a Receber não encontrado." });
    }

    let serie = null;
    if (cheque_receber.serie) {
      serie = await Serie.findOne({ where: { codigo: cheque_receber.serie } }); // Usa o modelo Serie
    }

    const cheque_receberCompleto = {
      ...cheque_receber.dataValues,
      serie: serie ? serie.dataValues : null,
    };

    res.json(cheque_receberCompleto);
  } catch (error) {
    console.error("Erro ao buscar Cheque Receber:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.create = async function (req, res) {
  let data_cadastro = new Date();
  req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];
  const cheque_receber = await ChequeReceber.create(req.body);
  res.json(cheque_receber);
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await ChequeReceber.findOne({
    where: { codigo: helper.verificarDecodificarPk(id) },
  });
  if (!foundItem) {
    res.send({
      message: `Cheque Receber ${id} não encontrado.`,
    });
  }

  await foundItem
    .update(req.body)
    .then((num) => {
      if (num) {
        res.send({
          message: `Cheque Receber ${id} atualizado.`,
        });
      } else {
        res.send({
          message: `Cheque Receber ${id} não foi encontrado ou algum dado não pôde ser alterado!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na atualização do Cheque Receber " + id,
      });
    });
};

module.exports.delete = async function (req, res) {
  const id = req.params.id;
  var list_ids = [];

  id.split(",").forEach(function (value) {
    list_ids.push(helper.verificarDecodificarPk(value));
  });
  await ChequeReceber.destroy({ where: { codigo: { [Op.in]: list_ids } } })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Cheque Receber(s) ${id} removido(s).`,
        });
      } else {
        res.send({
          message: `Cheque Receber(s) ${id} não encontrado(s)!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remoção do(s) Cheque Receber(s) " + id,
      });
    });
};
