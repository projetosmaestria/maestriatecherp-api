const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const APISaxTabelaPreco = database.define('parametro_api_sax_tabela_preco', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    tabela_preco_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'TABELA_PRECO_ID',
    },
    paramentro_api_sax_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PARAMETRO_API_SAX_ID',
    }
})

module.exports = APISaxTabelaPreco;