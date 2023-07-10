const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const TabelaPrecoCliente = database.define('tabprecos_vendedor', {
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
        default: 0,
        field: 'VENDEDOR',
    },
    tabela: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'COD_TABELA',
    },
    padrao: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'PADRAO',
    }
})

module.exports = TabelaPrecoCliente;