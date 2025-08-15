const Op = require("sequelize").Op;
const ContasReceber = require("../../models/financeiro/contas_receber");
const PlanoFinanceiro = require("../../models/financeiro/plano_financeiro");
const Serie = require("../../models/geral/series");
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

        // Buscar contas a receber
        const queryOptions = {
            where: where,
            order: [[campo, ordem]]
        };
        if (limit !== -1) {
            queryOptions.offset = offset;
            queryOptions.limit = limit;
        }
        let contas_receber = await ContasReceber.findAll(queryOptions);

        // Filtrar por centro_custo.total_result = 'S', se incluir_transferencias estiver ativo irá desconsiderar total_result
        if (req.query.incluir_transferencias !== "S") {
            const contasFiltradas = [];
            for (const conta of contas_receber) {
                if (conta.centro_custo) {
                    const plano = await PlanoFinanceiro.findOne({
                        where: { codigo: conta.centro_custo }
                    });
                    // Incluir apenas se total_result for 'N' ou se não houver plano associado
                    if (!plano || plano.total_result === 'S') {
                        contasFiltradas.push(conta);
                    }
                } else {
                    // Incluir contas sem centro_custo definido
                    contasFiltradas.push(conta);
                }
            }
            contas_receber = contasFiltradas;
        }

        if (contas_receber.length > 0) {
            const clientesCodigos = [...new Set(contas_receber.map(conta => conta.cliente).filter(codigo => codigo))];
            const seriesCodigos = [...new Set(contas_receber.map(conta => conta.serie).filter(codigo => codigo))];
            const [clientes, series] = await Promise.all([
                Cliente.findAll({ where: { codigo: clientesCodigos } }),
                Serie.findAll({ where: { codigo: seriesCodigos } })
            ]);
            const clientesMap = clientes.reduce((map, cliente) => {
                map[cliente.codigo] = cliente.toJSON();
                return map;
            }, {});
            const seriesMap = series.reduce((map, serie) => {
                map[serie.codigo] = serie.toJSON();
                return map;
            }, {});
            contas_receber.forEach(conta => {
                if (conta.cliente) {
                    conta.dataValues.cliente = clientesMap[conta.cliente];
                }
                if (conta.serie) {
                    conta.dataValues.serie = seriesMap[conta.serie];
                }
            });
        }

        const contas_receber_count = contas_receber.length;
        res.json({
            total: contas_receber_count,
            data: contas_receber,
        });
    } catch (error) {
        console.error("Erro ao buscar Contas a Receber:", error);
        res.status(500).json({ error: "Erro interno no servidor" });
    }
};

module.exports.read = async function (req, res) {
  try {
    const contas_receber = await ContasReceber.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!contas_receber) {
      return res
        .status(404)
        .json({ message: "Contas a Receber não encontrado." });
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
