const Sequelize = require('sequelize');
const database = require('../databases/sq_publico');

const PedidoStatus = database.define('cad_status', {
    CODIGO: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true
    },
    SITUACAO: {
        type: Sequelize.ENUM(['True', 'False']),
        allowNull: false,
        defaultValue: 'True'
    },
    DESCRICAO: {
        type: Sequelize.STRING
    }
})

module.exports = PedidoStatus;