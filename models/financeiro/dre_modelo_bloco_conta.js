const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const DreModeloBlocoConta = database.define('dre_modelo_bloco_conta', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    bloco_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'BLOCO_ID'
    },
    cod_contabil: {
        type: Sequelize.STRING(50),
        allowNull: false,
        field: 'COD_CONTABIL'
    }
}, {
    tableName: 'dre_modelo_bloco_conta',
    timestamps: false
});

module.exports = DreModeloBlocoConta;
