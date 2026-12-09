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

/*
 * Listagem usada pelos dashboards do Financeiro (cheques a receber no período). Delegada ao serviço da tela de
 * Cheques recebidos (services/financeiro/cheque_recebido): o código antigo filtrava por campos que não existem na
 * tabela (data_pgto, valor_pago, id_projeto...) e ignorava situação e empresa.
 */
module.exports.index = require('./cheque_recebido').dashboard;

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
