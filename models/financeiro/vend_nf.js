const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const VendNf = database.define('vend_nf', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    cod_nf: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'COD_NF'
    },
    vendedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'VENDEDOR'
    },
    seq: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'SEQ'
    }
})

module.exports = VendNf;