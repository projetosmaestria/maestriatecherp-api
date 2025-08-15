const Op = require("sequelize").Op;
const ContasPagar = require("../../models/financeiro/contas_pagar");
const PlanoFinanceiro = require("../../models/financeiro/plano_financeiro");
const Fornecedor = require("../../models/compra/fornecedor");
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

    let contas_pagar = await ContasPagar.findAll(queryOptions);

    // Filtrar por centro_custo.total_result = 'S', se incluir_transferencias estiver ativo irá desconsiderar total_result
    if (req.query.incluir_transferencias !== "S") {
      const contasFiltradas = [];
      for (const conta of contas_pagar) {
        if (conta.centro_custo) {
          const plano = await PlanoFinanceiro.findOne({
            where: { codigo: conta.centro_custo },
          });
          // Incluir apenas se total_result for 'S' ou se não houver plano associado
          if (!plano || plano.total_result === "S") {
            contasFiltradas.push(conta);
          }
        } else {
          // Incluir contas sem centro_custo definido
          contasFiltradas.push(conta);
        }
      }
      contas_pagar = contasFiltradas;
    }

    if (contas_pagar.length > 0) {
      // Buscar todos os fornecedores de uma vez
      const fornecedoresCodigos = [
        ...new Set(
          contas_pagar
            .map((conta) => conta.fornecedor)
            .filter((codigo) => codigo)
        ),
      ];
      const fornecedores = await Fornecedor.findAll({
        where: { codigo: fornecedoresCodigos },
      });

      // Criar mapa para fornecedores
      const fornecedoresMap = fornecedores.reduce((map, fornecedor) => {
        map[fornecedor.codigo] = fornecedor.toJSON();
        return map;
      }, {});

      // Associar fornecedores às contas
      const contasComFornecedores = contas_pagar.map((conta) => {
        const contaJson = conta.toJSON();
        if (conta.fornecedor) {
          contaJson.fornecedor = fornecedoresMap[conta.fornecedor];
        }
        return contaJson;
      });

      const contas_pagar_count = await ContasPagar.count({ where });

      res.json({
        total: contas_pagar_count,
        data: contasComFornecedores,
      });
    } else {
      res.json({
        total: 0,
        data: [],
      });
    }
  } catch (error) {
    console.error("Erro ao buscar Contas Pagar:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.read = async function (req, res) {
  try {
    // 1. Busca a conta a pagar
    const contas_pagar = await ContasPagar.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!contas_pagar) {
      return res
        .status(404)
        .json({ message: "Contas a Pagar não encontrado." });
    }

    // 2. Busca o fornecedor separadamente
    const fornecedor = await Fornecedor.findOne({
      where: { codigo: contas_pagar.fornecedor },
    });

    // 3. Combina os resultados
    const consta_pagarCompleto = {
      ...contas_pagar.toJSON(),
      fornecedor: fornecedor ? fornecedor.toJSON() : null,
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
