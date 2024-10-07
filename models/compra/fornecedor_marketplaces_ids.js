const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const FornecedorMarketplaceIds = database.define('fornecedor_marketplaces_ids', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    fornecedor_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FORNECEDOR_ID',
    },
    marketplace_id: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'MARKETPLACE_ID',
    },
    marketplace: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'MARKETPLACE',
    },
    filial_sisecommerce_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'FILIAL_SISECOMMERCE_ID',
    },
    centro_custo_sisecommerce_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CENTRO_CUSTO_SISECOMMERCE_ID',
    }
})

module.exports = FornecedorMarketplaceIds