const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ClienteTiposRecebimento = database.define('cliente_tipos_recebimento', {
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
    tipo_recebimento_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'TIPO_RECEBIMENTO_ID'
    },
    sequencia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SEQUENCIA'
    }
});

module.exports = ClienteTiposRecebimento;