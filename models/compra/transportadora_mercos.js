const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const TransportadoraMercos = database.define('transportadora_mercos', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'FILIAL',
    },
    fornecedor_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FORNECEDOR_ID',
    },
    mercos_id: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'MERCOS_ID',
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO',
    }
})

module.exports = TransportadoraMercos