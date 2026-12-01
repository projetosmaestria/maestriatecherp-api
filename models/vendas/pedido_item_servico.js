const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const PedidoItemServico = database.define('ser_orca', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    orcamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ORCAMENTO',
    },
    sequencia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SEQUENCIA',
    },
    servico: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SERVICO',
    },
    complemento: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'COMPLEMENTO',
    },
    quantidade: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'QUANTIDADE',
    },
    unitario: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'UNITARIO',
    },
    desconto: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'DESCONTO',
    },
})

module.exports = PedidoItemServico;