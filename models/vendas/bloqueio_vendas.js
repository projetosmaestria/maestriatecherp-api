const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const BloqueioVendas = database.define('bloq_venda', {
    desconto_maximo: {
        type: Sequelize.FLOAT,
        allowNull: false,
        default: 0,
        field: 'DESC_MAXIMO'
    },
})

BloqueioVendas.removeAttribute('id');

module.exports = BloqueioVendas;