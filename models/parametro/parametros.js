const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Parametros = database.define('parametros', {
    fotos: {
        type: Sequelize.BLOB,
        allowNull: false,
        primaryKey: true,
        field: 'FOTOS'
    },
})

module.exports = Parametros;