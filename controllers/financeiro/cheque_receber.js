const Op = require("sequelize").Op;
const ChequeReceber = require("../../models/financeiro/cheque_receber");
const Cliente = require("../../models/geral/cliente");
const Serie = require("../../models/vendas/serie");
const helper = require("../../utils/helper.util");
const filiais = require("../../utils/filiais_usuario");
const bancoEmpresa = require("../../utils/banco_empresa");
const sequelize = require("sequelize");

/**
 * Cheques só das empresas liberadas ao usuário: a empresa dos títulos recebidos com o cheque (contas_cheques) ou,
 * sem título ligado, a empresa de depósito. null = sem restrição.
 */
async function condicaoEmpresas(req) {
  const titulos = await filiais.condicao(req, "R.FILIAL");
  if (!titulos) return null;
  const deposito = await filiais.condicao(req, "cheques.FILIAL_DEPOSITO");
  const F = bancoEmpresa.banco("financeiro");
  const ligado = `SELECT 1 FROM ${F}.contas_cheques CC JOIN ${F}.ct_receb R ON R.CODIGO = CC.CT_PAGAR_RECEB
    WHERE CC.CHEQ_EMIT_RECEB = cheques.CODIGO AND CC.EMIT_RECEB = 'R' AND CC.PAGAR_RECEB = 'R'`;
  return sequelize.literal(`(EXISTS (${ligado} ${titulos}) OR (NOT EXISTS (${ligado}) AND 1 = 1 ${deposito}))`);
}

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
    const empresas = await condicaoEmpresas(req);
    if (empresas) where[Op.and] = [empresas];
    if (req.query.data_pgto) {
      where.data_pgto = req.query.data_pgto;
    }
    if (req.query.valor_pago) {
      where.valor_pago = req.query.valor_pago;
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
    const empresas = await condicaoEmpresas(req);
    const cheque_receber = await ChequeReceber.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id), ...(empresas ? { [Op.and]: [empresas] } : {}) },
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

const GRAVACAO_FECHADA = 'Os cheques recebidos são cadastrados na baixa do recebimento (Financeiro > Recebimentos > Baixar) e o depósito, a devolução e a exclusão são feitos no MaestriaTech desktop.';

/*
 * Gravação fechada: cheques recebidos (financeiro.cheques) só são gravados pela baixa de títulos a receber (serviço único services/financeiro/baixa/,
 * rota /baixa_titulos) e alterados pelo SAX desktop (depósito, devolução, conciliação). Ver "Baixa de títulos" no api/CLAUDE.md.
 */
function gravacaoFechada(res) {
  return res.status(405).json({ message: GRAVACAO_FECHADA });
}

module.exports.create = async function (req, res) {
  return gravacaoFechada(res);
};

module.exports.update = async function (req, res) {
  return gravacaoFechada(res);
};

module.exports.delete = async function (req, res) {
  return gravacaoFechada(res);
};
