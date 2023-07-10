const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const APISaxEmpresa = database.define('parametro_api_sax_empresas', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    empresa_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'EMPRESA_ID',
    },
    paramentro_api_sax_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PARAMETRO_API_SAX_ID',
    }
})

module.exports = APISaxEmpresa;