const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const produto_lote = database.define('pro_lote', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    lote: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '0',
        field: 'LOTE'
    },
    item: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '0',
        field: 'item'
    },
    pedido: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '0',
        field: 'PEDIDO'
    },
    sequencia: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SEQUENCIA'
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PRODUTO'
    },
    qtde: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: '0.0000000',
        field: 'QTDE'
    },
    produzido: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: '0.0000000',
        field: 'PRODUZIDO'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '0',
        field: 'SINCRONIZADO'
    },
    lig_prod_referencia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '0',
        field: 'LIG_PROD_REFERENCIA'
    },
    observacao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'observacao'
    },
    criar_montagem: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: true,
        default: 'N',
        field: 'CRIAR_MONTAGEM'
    },
})

module.exports = produto_lote;