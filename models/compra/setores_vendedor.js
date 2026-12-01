const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const SetorVendedor = database.define('setores_vendedor', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    setor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'COD_SETOR',
    },
    vendedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'VENDEDOR',
    },
    padrao: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'PADRAO',
    }
})

module.exports = SetorVendedor;