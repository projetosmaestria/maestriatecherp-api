const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const prod_engenharia = database.define('com_prod', {
    
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PRODUTO'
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
        allowNull: true,
        field: 'QUANTIDADE'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SINCRONIZADO'
    },
    perda: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'PERDA'
    },
    origem: {
        type: Sequelize.ENUM('ESTRUTURA','CARACTERISTICA_GRADE'),
        allowNull: false,
        default: 'ESTRUTURA',
        field: 'ORIGEM'
    },
})

module.exports = prod_engenharia;