const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const APISaxSetorEstoque = database.define('parametro_api_sax_setor_estoque', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    setor_estoque_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SETOR_ESTOQUE_ID',
    },
    paramentro_api_sax_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PARAMETRO_API_SAX_ID',
    }
})

module.exports = APISaxSetorEstoque;