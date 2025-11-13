const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ficha_termo = database.define('fichas_termo', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'id',
    },
    dominio: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'dominio'
    },
    nome_ficha: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '0',
        field: 'NOME'
    },
    data_criacao: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'data_criacao'
    },
    data_atualizacao: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'data_atualizacao'
    }
})

module.exports = ficha_termo;