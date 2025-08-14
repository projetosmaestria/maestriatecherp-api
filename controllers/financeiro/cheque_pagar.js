const Op = require("sequelize").Op;
const ChequePagar = require("../../models/financeiro/cheque_pagar");
const Fornecedor = require("../../models/compra/fornecedor");
const ContaMovimento = require("../../models/financeiro/contas_movimento");
const helper = require("../../utils/helper.util");

module.exports.index = async function (req, res) {
  try {
    const offset =
      typeof req.query.offset === "undefined" ? 0 : parseInt(req.query.offset);
    const limit =
      typeof req.query.limit === "undefined" ? 100 : parseInt(req.query.limit);
    let campo = "codigo";
    let ordem = "desc";

    if (typeof req.query.ordem !== "undefined") {
      const req_ordem = JSON.parse(req.query.ordem);
      if (req_ordem[0].campo) campo = req_ordem[0].campo;
      if (req_ordem[0].ordem) ordem = req_ordem[0].ordem;
    }

    const where = {};

    if (req.query.data_pgto) {
      const datas = req.query.data_pgto.split(",").map((d) => d.trim());
      if (datas.length > 1) {
        where.data_pgto = { [Op.in]: datas };
      } else {
        where.data_pgto = datas[0];
      }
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

    if (req.query.data_inicial || req.query.data_final || req.query.vencimento__ne) {
      const vencimentoConditions = [];

      // Adiciona data_inicial (Op.gte) se existir
      if (req.query.data_inicial && req.query.data_inicial !== "") {
        vencimentoConditions.push({ [Op.gte]: req.query.data_inicial });
      }

      // Adiciona data_final (Op.lte) se existir
      if (req.query.data_final && req.query.data_final !== "") {
        vencimentoConditions.push({ [Op.lte]: req.query.data_final });
      }

      // Adiciona vencimento__ne (Op.notIn) se existir
      if (req.query.vencimento__ne) {
        const datas = req.query.vencimento__ne.split(",").map((d) => d.trim());
        vencimentoConditions.push({ [Op.notIn]: datas });
      }

      // Se houver condições, aplica todas com Op.and
      if (vencimentoConditions.length > 0) {
        where.vencimento = { [Op.and]: vencimentoConditions };
      }
    }

    if (req.query.data_baixa) {
      const datas = req.query.data_baixa.split(",").map((d) => d.trim());
      where.data_baixa = { [Op.in]: datas };
    }

    if (typeof req.query.texto !== "undefined" && req.query.texto != "") {
      let txt = req.query.texto;
      if (
        ['"', ",", ".", "+", "-", "*"].includes(txt.substring(txt.length - 1))
      ) {
        where.codigo = helper.verificarDecodificarPk(
          txt.substring(0, txt.length - 1)
        );
      } else {
        Object.assign(where, helper.buscaTexto(txt, ["nome"]));
      }
    }

    const queryOptions = {
      where: where,
      order: [[campo, ordem]],
    };

    if (limit !== -1) {
      queryOptions.offset = offset;
      queryOptions.limit = limit;
    }

    const cheque_pagar = await ChequePagar.findAll(queryOptions);

    if (cheque_pagar.length > 0) {
      // Buscar todos os fornecedores de uma vez
      const fornecedoresCodigos = [
        ...new Set(
          cheque_pagar
            .map((cheque) => cheque.fornecedor)
            .filter((codigo) => codigo)
        ),
      ];
      const fornecedores = await Fornecedor.findAll({
        where: { codigo: fornecedoresCodigos },
      });
      // Buscar todas as contas de uma vez
      const contasCodigos = [
        ...new Set(
          cheque_pagar.map((cheque) => cheque.conta).filter((codigo) => codigo)
        ),
      ];
      const contas = await ContaMovimento.findAll({
        where: { codigo: contasCodigos },
      });

      // Criar mapas para relacionamentos
      const fornecedoresMap = fornecedores.reduce((map, fornecedor) => {
        map[fornecedor.codigo] = fornecedor.toJSON();
        return map;
      }, {});

      const contasMap = contas.reduce((map, conta) => {
        map[conta.codigo] = conta.toJSON();
        return map;
      }, {});

      // Associar fornecedores e contas aos cheques
      const chequesComRelacionamentos = cheque_pagar.map((cheque) => {
        const chequeJson = cheque.toJSON();

        if (cheque.fornecedor && fornecedoresMap[cheque.fornecedor]) {
          chequeJson.fornecedor = fornecedoresMap[cheque.fornecedor];
        }

        if (cheque.conta && contasMap[cheque.conta]) {
          chequeJson.conta_detalhes = contasMap[cheque.conta];
        }

        return chequeJson;
      });

      const cheque_pagar_count = await ChequePagar.count({ where });

      res.json({
        total: cheque_pagar_count,
        data: chequesComRelacionamentos,
      });
    } else {
      res.json({
        total: 0,
        data: [],
      });
    }
  } catch (error) {
    console.error("Erro ao buscar Cheque Pagar:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.read = async function (req, res) {
  try {
    // 1. Busca a Cheque a pagar
    const cheque_pagar = await ChequePagar.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!cheque_pagar) {
      return res
        .status(404)
        .json({ message: "Cheque a Pagar não encontrado." });
    }

    // 2. Busca o fornecedor separadamente
    const fornecedor = await Fornecedor.findOne({
      where: { codigo: cheque_pagar.fornecedor },
    });

    // 3. Combina os resultados
    const consta_pagarCompleto = {
      ...cheque_pagar.toJSON(),
      fornecedor: fornecedor ? fornecedor.toJSON() : null,
    };

    res.json(consta_pagarCompleto);
    console.log(consta_pagarCompleto);
  } catch (error) {
    console.error("Erro ao buscar Cheque Pagar:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.create = async function (req, res) {
  let data_cadastro = new Date();
  req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];
  const cheque_pagar = await ChequePagar.create(req.body);
  res.json(cheque_pagar);
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await ChequePagar.findOne({
    where: { codigo: helper.verificarDecodificarPk(id) },
  });
  if (!foundItem) {
    res.send({
      message: `Cheque Pagar ${id} não encontrado.`,
    });
  }

  await foundItem
    .update(req.body)
    .then((num) => {
      if (num) {
        res.send({
          message: `Cheque Pagar ${id} atualizado.`,
        });
      } else {
        res.send({
          message: `Cheque Pagar ${id} n�o foi encontrado ou algum dado n�o p�de ser alterado!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na atualiza��o do Cheque Pagar " + id,
      });
    });
};

module.exports.delete = async function (req, res) {
  const id = req.params.id;
  var list_ids = [];

  id.split(",").forEach(function (value) {
    list_ids.push(helper.verificarDecodificarPk(value));
  });
  await ChequePagar.destroy({ where: { codigo: { [Op.in]: list_ids } } })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Cheque Pagar(s) ${id} removido(s).`,
        });
      } else {
        res.send({
          message: `Cheque Pagar(s) ${id} não encontrado(s)!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remo��o do(s) Cheque Pagar(s) " + id,
      });
    });
};
