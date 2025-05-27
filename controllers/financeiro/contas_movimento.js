const Op = require("sequelize").Op;
const contasMovimento = require("../../models/financeiro/contas_movimento");
const mvConta = require("../../models/financeiro/mv_conta");
const helper = require("../../utils/helper.util");

function getMesAnterior() {
  const data = new Date();
  data.setMonth(data.getMonth() - 1);
  return {
    inicio: new Date(data.getFullYear(), data.getMonth(), 1),
    fim: new Date(data.getFullYear(), data.getMonth() + 1, 0),
  };
}

module.exports.index = async function (req, res) {
  try {
    // Configuração inicial (offset, limit, ordenação)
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

    // Construção do where
    var where = [];
    if (typeof req.query.texto !== "undefined" && req.query.texto != "") {
      let txt = req.query.texto;
      if (
        ['"', ",", ".", "+", "-", "*"].includes(
          txt.substring(txt.length - 1)
        ) &&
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

    // Consulta principal
    let contas_movimento = null;
    if (limit == -1) {
      contas_movimento = await contasMovimento.findAll({
        where: where,
        order: [[campo, ordem]],
      });
    } else {
      contas_movimento = await contasMovimento.findAll({
        where: where,
        offset: offset,
        limit: limit,
        order: [[campo, ordem]],
      });
    }

    const contasCompleto = await Promise.all(
      contas_movimento.map(async (conta) => {
        const contaJson = conta.toJSON();
        const { inicio, fim } = getMesAnterior();

        // Busca TODOS os movimentos da conta
        const movimentos = await mvConta.findAll({
          where: { conta: conta.codigo },
        });

        // Busca movimentos do mês ANTERIOR
        const movimentosMesAnterior = await mvConta.findAll({
          where: {
            conta: conta.codigo,
            data_mvto: {
          [Op.gte]: new Date(req.query.data_inicial || '1970-01-01'),
          [Op.lte]: new Date(req.query.data_final || new Date())
        }
          },
        });

        // Calcula totais de entradas (C) e saídas (D) - MÊS ATUAL
        let totalEntradas = 0;
        let totalSaidas = 0;

        movimentos.forEach((mov) => {
          if (mov.credito_debito === "C") {
            totalEntradas += parseFloat(mov.valor) || 0;
          } else if (mov.credito_debito === "D") {
            totalSaidas += parseFloat(mov.valor) || 0;
          }
        });

        // Calcula totais de entradas (C) e saídas (D) - MÊS ANTERIOR
        let totalEntradasAnterior = 0;
        let totalSaidasAnterior = 0;

        movimentosMesAnterior.forEach((mov) => {
          if (mov.credito_debito === "C") {
            totalEntradasAnterior += parseFloat(mov.valor) || 0;
          } else if (mov.credito_debito === "D") {
            totalSaidasAnterior += parseFloat(mov.valor) || 0;
          }
        });

        const saldoAnterior = totalEntradasAnterior - totalSaidasAnterior;

        contaJson.movimentos = {
          entradas: totalEntradas,
          saidas: totalSaidas,
          saldo: totalEntradas - totalSaidas,
          saldo_anterior: saldoAnterior
        };

        return contaJson;
      })
    );

    const contas_movimento_count = await contasMovimento.count({ where });

    res.json({
      total: contas_movimento_count,
      data: contasCompleto,
    });
  } catch (error) {
    console.error("Erro ao buscar Contas Movimento:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.read = async function (req, res) {
  try {
    // 1. Busca a conta a pagar
    const conta = await contasMovimento.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!conta) {
      return res
        .status(404)
        .json({ message: "Contas Movimento não encontrado." });
    }

    const { inicio, fim } = getMesAnterior();

    // Busca TODOS os movimentos da conta
    const movimentos = await mvConta.findAll({
      where: { conta: conta.codigo },
    });

    // Busca movimentos do mês ANTERIOR
    const movimentosMesAnterior = await mvConta.findAll({
      where: {
        conta: conta.codigo,
        data_mvto: {
          [Op.gte]: inicio,
          [Op.lte]: fim,
        },
      },
    });

    // Calcula totais de entradas (C) e saídas (D) - MÊS ATUAL
    let totalEntradas = 0;
    let totalSaidas = 0;

    movimentos.forEach((mov) => {
      if (mov.credito_debito === "C") {
        totalEntradas += parseFloat(mov.valor) || 0;
      } else if (mov.credito_debito === "D") {
        totalSaidas += parseFloat(mov.valor) || 0;
      }
    });

    // Calcula totais de entradas (C) e saídas (D) - MÊS ANTERIOR
    let totalEntradasAnterior = 0;
    let totalSaidasAnterior = 0;

    movimentosMesAnterior.forEach((mov) => {
      if (mov.credito_debito === "C") {
        totalEntradasAnterior += parseFloat(mov.valor) || 0;
      } else if (mov.credito_debito === "D") {
        totalSaidasAnterior += parseFloat(mov.valor) || 0;
      }
    });

    const saldoAnterior = totalEntradasAnterior - totalSaidasAnterior;

    // 4. Combina os resultados
    const contaCompleta = {
      ...conta.toJSON(),
      fornecedor: fornecedor ? fornecedor.toJSON() : null,
      movimentos: {
        entradas: totalEntradas,
        saidas: totalSaidas,
        saldo: totalEntradas - totalSaidas,
        saldo_anterior: saldoAnterior,
        detalhes: movimentos.map((m) => m.toJSON()),
      },
    };

    res.json(contaCompleta);
  } catch (error) {
    console.error("Erro ao buscar Contas Movimento:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

// Os métodos create, update e delete permanecem os mesmos
module.exports.create = async function (req, res) {
  let data_cadastro = new Date();
  req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];
  const contas_movimento = await contasMovimento.create(req.body);
  res.json(contas_movimento);
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await contasMovimento.findOne({
    where: { codigo: helper.verificarDecodificarPk(id) },
  });
  if (!foundItem) {
    res.send({
      message: `Contas Movimento ${id} não encontrado.`,
    });
  }

  await foundItem
    .update(req.body)
    .then((num) => {
      if (num) {
        res.send({
          message: `Contas Movimento ${id} atualizado.`,
        });
      } else {
        res.send({
          message: `Contas Movimento ${id} não foi encontrado ou algum dado não pôde ser alterado!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na atualização do Contas Movimento " + id,
      });
    });
};

module.exports.delete = async function (req, res) {
  const id = req.params.id;
  var list_ids = [];

  id.split(",").forEach(function (value) {
    list_ids.push(helper.verificarDecodificarPk(value));
  });
  await contasMovimento
    .destroy({ where: { codigo: { [Op.in]: list_ids } } })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Contas Movimento(s) ${id} removido(s).`,
        });
      } else {
        res.send({
          message: `Contas Movimento(s) ${id} não encontrado(s)!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remoção do(s) Contas Movimento(s) " + id,
      });
    });
};
