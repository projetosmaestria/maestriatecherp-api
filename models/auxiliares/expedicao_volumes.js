const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Banco = database.define('expedicoes_volumes', {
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
    produto_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PRODUTO_ID'
    },
    volume: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VOLUME'
    },
    quantidade_separada: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        field: 'QUANTIDADE_SEPARADA'
    }
})

module.exports = Banco;