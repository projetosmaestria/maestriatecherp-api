const Sequelize = require('sequelize');
const database = require('../../../databases/sq_principal');

const SetorEstoq = database.define('integracao_wapstore_setor_estoq', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    integracao_wapstore_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'INTEGRACAO_WAPSTORE_ID'
    },
    setor_estoque_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SETOR_ESTOQUE_ID'
    }
})

module.exports = SetorEstoq;