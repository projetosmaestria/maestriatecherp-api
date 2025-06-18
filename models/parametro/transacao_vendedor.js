const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const TransacaoVendedor = database.define('transacoes_vendedor', {

    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    vendedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'VENDEDOR',
    },
    cod_transacao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'COD_TRANSACAO',
    },
    empresa: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'EMPRESA',
    },
})

module.exports = TransacaoVendedor;