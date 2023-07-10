const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const APISaxMarca = database.define('parametro_api_sax_marca', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    marca_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'MARCA_ID',
    },
    paramentro_api_sax_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PARAMETRO_API_SAX_ID',
    }
})

module.exports = APISaxMarca;