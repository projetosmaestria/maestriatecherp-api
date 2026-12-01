const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const ExpedicaoEspSep = database.define('expedicao_esp_sep', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    expedicao_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'EXPEDICAO_ID'
    },
    numero_nf: {
        type: Sequelize.STRING(50),
        allowNull: true,
        field: 'NUMERO_NF'
    },
    produto_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PRODUTO_ID'
    },
    usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'USUARIO_ID'
    },
    quantidade_separar: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        field: 'QUANTIDADE_SEPARAR'
    },
    data_criacao: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW,
        field: 'DATA_CRIACAO'
    }
}, {
    tableName: 'expedicao_esp_sep',
    timestamps: false
});

module.exports = ExpedicaoEspSep;
