const Sequelize = require("sequelize");
const database = require("../../databases/sq_financeiro");

const ContasReceber = database.define("ct_receb", {
  codigo: {
    type: Sequelize.INTEGER,
    autoIncrement: true,
    allowNull: false,
    primaryKey: true,
    field: "CODIGO",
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
  cliente: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "CLIENTE",
  },
  plano_financeiro: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "CENTRO_CUSTO",
  },
  centro_custo: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "DEPART"
  },
  parcela_id: {
    type: Sequelize.INTEGER,
    allowNull: true,
    field: "PARCELA_ID",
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
  valor_pago: {
    type: Sequelize.DECIMAL,
    allowNull: true,
    field: "VALOR_PAGO",
  },
  data_pagamento: {
    type: Sequelize.DATE,
    allowNull: true,
    field: "DATA_PGTO",
  },
  caucao: {
    type: Sequelize.DATE,
    allowNull: true,
    field: "CAUCAO"
  },
  cartorio: {
    type: Sequelize.DATE,
    allowNull: true,
    field: "CARTORIO"
  },
  tipo_recebimento: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "TIPO_RECEBIMENTO",
  },
  competencia: {
    type: Sequelize.STRING,
    allowNull: false,
    field: "COMPETENCIA",
  },
  impres_duplic: {
    type: Sequelize.ENUM("S", "N"),
    allowNull: false,
    default: "N",
    field: "IMPRES_DUPLIC",
  },
  impresso: {
    type: Sequelize.CHAR,
    allowNull: false,
    default: "N",
    field: "IMPRESSO",
  },
  em_remessa: {
    type: Sequelize.ENUM("S", "N"),
    allowNull: false,
    default: "N",
    field: "EM_REMESSA",
  },
  parcial: {
    type: Sequelize.CHAR,
    allowNull: false,
    default: "N",
    field: "PARCIAL",
  },
  data_lancamento: {
    type: Sequelize.DATEONLY,
    allowNull: false,
    field: "DATA_LANCAMENTO",
  },
  desconto: {
    type: Sequelize.DECIMAL,
    allowNull: false,
    field: "DESCONTO",
  },
  juros: {
    type: Sequelize.DECIMAL,
    allowNull: false,
    field: "JUROS",
  },
  multa: {
    type: Sequelize.DECIMAL,
    allowNull: false,
    field: "VALOR_MULTA",
  },
  acrescimo: {
    type: Sequelize.DECIMAL,
    allowNull: false,
    field: "ACRESCIMO",
  },
  parcela: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "PARCELA",
  },
  id_projeto: {
    type: Sequelize.INTEGER,
    allowNull: true,
    field: "ID_PROJETO",
  },
  id_atividade: {
    type: Sequelize.INTEGER,
    allowNull: true,
    field: "ID_ATIVIDADE"
  },
  agrup_destino: {
    type: Sequelize.INTEGER,
    allownull: false,
    field: "AGRUP_DESTINO",
  },
  agrup_origem: {
    type: Sequelize.INTEGER,
    allownull: false,
    field: "AGRUP_ORIGEM",
  },
  num_bloqueto: {
    type: Sequelize.INTEGER,
    allowNull: true,
    field: "NUM_BLOQUETO",
  },
  vendedor: {
    type: Sequelize.STRING,
    allowNull: false,
    field: "VENDEDOR",
  },
  serie: {
    type: Sequelize.INTEGER,
    allowNull: false,
    field: "SERIE",
  },
  historico: {
    type: Sequelize.BLOB('long'),
    allowNull: true,
    field: "HISTORICO",
  },
  chave_mvto: {
    type: Sequelize.STRING,
    allowNull: true,
    field: "CHAVE_MVTO"
  },
  desconto_pontualidade: {
    type: Sequelize.INTEGER,
    allowNull: true,
    field: 'VALORDESCONTOPONTUALIDADE'
  },
  prazo_pontualidade: {
    type: Sequelize.INTEGER,
    allowNull: true,
    field: 'CARENCIADESCONTOPONTUALIDADE'
  },
});

module.exports = ContasReceber;
