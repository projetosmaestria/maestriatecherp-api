const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Parametros = database.define('parametros', {
    fotos: {
        type: Sequelize.BLOB,
        allowNull: false,
        primaryKey: true,
        field: 'FOTOS'
    },
    formula_estoque_real: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'FORMULA_ESTOQUE_REAL'
    },
})

module.exports = Parametros;