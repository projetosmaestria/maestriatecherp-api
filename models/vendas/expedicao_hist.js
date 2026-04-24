const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const ExpedicaoHist = database.define('expedicao_hist', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    expedicao_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'EXPEDICAO_ID'
    },
    numero_nf: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NUMERO_NF'
    },
    usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'USUARIO_ID'
    },
    historico: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'HISTORICO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    hora_cadastro: {
        type: Sequelize.TIME,
        allowNull: false,
        field: 'HORA_CADASTRO'
    }
}, {
    tableName: 'expedicao_hist',
    freezeTableName: true,
    timestamps: false
});

module.exports = ExpedicaoHist;
