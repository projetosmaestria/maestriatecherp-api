const Sequelize = require("sequelize");
const database = require("../../databases/sq_financeiro");

const ContasPagar = database.define("ct_pagar", {
  codigo: {
    type: Sequelize.INTEGER,
    autoIncrement: true,
    allowNull: false,
    primaryKey: true,
    field: "CODIGO",
  },
  chave_mvto: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "CHAVE_MVTO",
  },
  filial: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "FILIAL",
  },
  documento: {
    type: Sequelize.STRING,
    allowNull: false,
    field: "DOCUMENTO",
  },
  fornecedor: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "FORNECEDOR",
  },
  comprador: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "COMPRADOR",
  },
  valor: {
    type: Sequelize.DECIMAL,
    allowNull: false,
    field: "VALOR",
  },
  vencimento: {
    type: Sequelize.DATEONLY,
    allowNull: false,
    field: "VENCIMENTO",
  },
  historico: {
    type: Sequelize.BLOB('long'),
    allowNull: true,
    field: "HISTORICO",
  },
  centro_custo: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "CENTRO_CUSTO",
  },
  serie: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "SERIE",
  },
  parcela: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "PARCELA",
  },
  depart: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "DEPART",
  },
  valor_pago: {
    type: Sequelize.DECIMAL,
    allowNull: true,
    field: "VALOR_PAGO",
  },
  data_pagamento: {
    type: Sequelize.DATEONLY,
    allowNull: true,
    field: "DATA_PGTO",
  },
  parcial: {
    type: Sequelize.CHAR,
    allowNull: false,
    default: "N",
    field: "PARCIAL",
  },
  perc_mult: {
    type: Sequelize.DECIMAL,
    allowNull: true,
    field: "PERC_MULTA",
  },
  perc_juros: {
    type: Sequelize.DECIMAL,
    allowNull: true,
    field: "PERC_JUROS",
  },
  data_lancamento: {
    type: Sequelize.DATEONLY,
    allowNull: false,
    field: "DATA_LANCAMENTO",
  },
  desconto: {
    type: Sequelize.DECIMAL,
    allowNull: false,
    default: "0",
    field: "DESCONTO",
  },
  juros: {
    type: Sequelize.DECIMAL,
    allowNull: false,
    default: "0",
    field: "JUROS",
  },
  tipo_pagamento: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "TIPO_PAGAMENTO",
  },
  id_projeto: {
    type: Sequelize.INTEGER,
    allowNull: true,
    field: "ID_PROJETO",
  },
  id_atividade: {
    type: Sequelize.INTEGER,
    allowNull: true,
    field: "ID_ATIVIDADE",
  },
  agrup_destino: {
    type: Sequelize.INTEGER,
    allownull: false,
    field: "AGRUP_DESTINO",
  },
  competencia: {
    type: Sequelize.STRING,
    allowNull: false,
    field: "COMPETENCIA"
  }
});

module.exports = ContasPagar;