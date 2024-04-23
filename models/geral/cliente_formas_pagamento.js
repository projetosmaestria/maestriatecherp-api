const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ClienteFormaPagamento = database.define('cliente_formas_pagamento', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'Id'
    },
    cliente_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CLIENTE_ID'
    },
    forma_pagamento_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'FORMA_PAGAMENTO_ID'
    },
    sequencia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SEQUENCIA'
    }
});

module.exports = ClienteFormaPagamento;