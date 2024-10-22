const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ClienteSubregiao = database.define('clientes_subregiao', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    cliente_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CLIENTE'
    },
    subregiao_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SUBREGIAO'
    }
});

module.exports = ClienteSubregiao;