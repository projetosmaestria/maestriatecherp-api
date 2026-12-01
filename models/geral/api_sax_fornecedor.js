const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const APISaxFornecedor = database.define('parametro_api_sax_fornecedor', {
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
    paramentro_api_sax_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PARAMETRO_API_SAX_ID',
    }
})

module.exports = APISaxFornecedor;