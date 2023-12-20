const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const PedidoSaxWeb = database.define('pedido_saxweb', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    pedido_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PEDIDO_ID',
    },
    hash: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'HASH_PEDIDO',
    },
    qrcode: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'QRCODE_PEDIDO',
    }
})

module.exports = PedidoSaxWeb;