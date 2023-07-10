const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const TabelaPrecoProduto = database.define('prod_tabprecos', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    tabela: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'TABELA',
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'PRODUTO',
    },
    preco: {
        type: Sequelize.DOUBLE,
        allowNull: false,
        default: 0,
        field: 'PRECO',
    },
    promocao: {
        type: Sequelize.DOUBLE,
        allowNull: false,
        default: 0,
        field: 'PROMOCAO',
    },
    valid_prom: {
        type: Sequelize.DATE,
        allowNull: false,
        default: '0000-00-00',
        field: 'VALID_PROM',
    },
    validade_preco_normal: {
        type: Sequelize.DATE,
        allowNull: true,
        default: '0000-00-00',
        field: 'VALIDADE_PRECO_NORMAL',
    },
    preco_minimo: {
        type: Sequelize.DOUBLE,
        allowNull: true,
        default: 0,
        field: 'PRECO_MINIMO',
    },
    preco_minimo_promocao: {
        type: Sequelize.DOUBLE,
        allowNull: true,
        default: 0,
        field: 'PRECO_MINIMO_PROMOCAO',
    },
    promocional_marcado: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        default: 'N',
        field: 'PROMOCIONAL_MARCADO',
    },
})

module.exports = TabelaPrecoProduto;