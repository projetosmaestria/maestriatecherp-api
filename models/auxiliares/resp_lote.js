const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const produto_lote = database.define('resp_lote', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    lote: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '0',
        field: 'LOTE'
    },
    id_responsavel: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '0',
        field: 'ID_RESPONSAVEL'
    }
})

module.exports = produto_lote;