const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const composicao_lote = database.define('comp_lote', {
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
        field: 'ITEM'
    },
    seq: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SEQ'
    },
    subproduto: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SUBPRODUTO'
    },
    quantidade: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: '0.0000000',
        field: 'QUANTIDADE'
    },
    qtde_separada: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: '0.0000000',
        field: 'QTDE_SEPARADA'
    },
    qtde_montada: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: '0.0000000',
        field: 'QTDE_SEPARADA'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '0',
        field: 'SINCRONIZADO'
    },
})

module.exports = composicao_lote;