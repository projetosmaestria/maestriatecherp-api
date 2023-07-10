const Sequelize = require('sequelize');
const database = require('../../../databases/sq_publico');

const ProdutoID = database.define('produto_webcontinental_ids', {
    id: {
        type:Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    produto_id: {
        type:Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'PRODUTO_ID'
    },
    webcontinental_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'WEBCONTINENTAL_ID'
    },
    empresa_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'EMPRESA_ID'
    }
})

module.exports = ProdutoID;