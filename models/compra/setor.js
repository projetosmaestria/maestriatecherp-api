const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Hashids = require("hashids/cjs");
const Empresa = require('../parametro/empresa');

const Setor = database.define('setores', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            var codigo = this.getDataValue('codigo');
            var hashids = new Hashids(process.env.SECRET, 30);
            return hashids.encode(codigo);
        }
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FILIAL',
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    padrao_venda: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'PADRAO_VENDA'
    },
    padrao_compra: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'PADRAO_COMPRA'
    },
    padrao_producao: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'PADRAO_PRODUCAO'
    },
    est_atual: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'EST_ATUAL'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    estoque_real_vendas: {
        type: Sequelize.ENUM(['S','N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ESTOQUE_REAL_VENDAS'
    },
    ativo: {
        type: Sequelize.ENUM(['S','N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    }
})

Empresa.hasMany(Setor, { as: "setores" });
Setor.belongsTo(Empresa, {
  foreignKey: "filial",
  as: "empresas",
});

module.exports = Setor;
