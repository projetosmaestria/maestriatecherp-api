const Op = require("sequelize").Op;
const CartaoReceber = require("../../models/financeiro/cartao_receber");
const ContasMovimento = require("../../models/financeiro/contas_movimento");
const Cartoes = require("../../models/financeiro/cartoes");
const Cliente = require("../../models/geral/cliente");
const helper = require("../../utils/helper.util");
const contasAcesso = require("../../services/financeiro/contas_acesso");
const bancoEmpresa = require("../../utils/banco_empresa");
const { QueryTypes } = require("sequelize");
const db_financeiro = require("../../databases/sq_financeiro");

/** Contas visíveis ao usuário (empresa liberada e conta liberada em Contas do colaborador); null = todas. */
async function contasVisiveis(req) {
  const cond = await contasAcesso.condicaoCompleta(req, "C");
  if (!cond) return null;
  const linhas = await db_financeiro.query(`SELECT C.CODIGO c FROM ${bancoEmpresa.banco("financeiro")}.ct_mvto C WHERE 1 = 1 ${cond}`, { type: QueryTypes.SELECT });
  return linhas.map((l) => Number(l.c));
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
    // Recebíveis só das contas visíveis ao usuário (empresa e conta liberadas)
    const visiveis = await contasVisiveis(req);
    if (visiveis) where.conta = { [Op.in]: visiveis.length ? visiveis : [-1] };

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

    const visiveis = cartao_receber ? await contasVisiveis(req) : null;
    if (!cartao_receber || (visiveis && !visiveis.includes(Number(cartao_receber.conta)))) {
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

const GRAVACAO_FECHADA = 'Os recebíveis de cartão são lançados na baixa do recebimento (Financeiro > Recebimentos > Baixar) e baixados pela conciliação de cartões; a alteração e a exclusão são feitas no MaestriaTech desktop.';

/*
 * Gravação fechada: recebíveis de cartão (financeiro.cartao_mvtos) só são gravados pela baixa de títulos a receber (serviço único services/financeiro/baixa/,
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
