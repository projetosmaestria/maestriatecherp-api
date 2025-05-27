const Sequelize = require("sequelize");
const database = require("../../databases/sq_principal");

const Rastreamento = database.define("codigo_rastreamento", {
  codigo: {
    type: Sequelize.INTEGER,
    autoIncrement: true,
    allowNull: false,
    primaryKey: true,
    field: "CODIGO",
  },
  cod_orcamento: {
    type: Sequelize.INTEGER,
    allowNull: true,
    primaryKey: true,
    field: "COD_ORCAMENTO",
  },
  cod_nf: {
    type: Sequelize.INTEGER,
    allowNull: true,
    primaryKey: true,
    field: "COD_NF",
  },
  cod_rastreio: {
    type: Sequelize.INTEGER,
    allowNull: true,
    primaryKey: true,
    field: "COD_RASTREIO",
  },
  data_coleta: {
    type: Sequelize.DATE,
    allowNull: true,
    primaryKey: true,
    field: "DATA_COLETA",
    
  },
  data_previsao_entrega: {
    type: Sequelize.DATE,
    allowNull: true,
    primaryKey: true,
    field: "DATA_PREVISAO_ENTREGA",
  },
  data_entrega: {
    type: Sequelize.DATE,
    allowNull: true,
    primaryKey: true,
    field: "DATA_ENTREGA",
  },
  data_cadastro: {
    type: Sequelize.DATE,
    allowNull: true,
    primaryKey: true,
    field: "DATA_CADASTRO",
  },
  observacoes: {
    type: Sequelize.STRING,
    allowNull: true,
    primaryKey: true,
    field: "OBSERVACOES",
  }
});

module.exports = Rastreamento;
