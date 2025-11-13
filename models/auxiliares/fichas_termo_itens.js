const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ficha_termo = database.define('fichas_termo_itens', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'id',
    },
    ficha_termo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ficha_termo_id'
    },
    numero_ordem: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'numero_ordem'
    },
    campo_nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'campo_nome'
    },
    campo_valor: {
        type: Sequelize.TEXT,
        allowNull: false,
        field: 'campo_valor'
    },
    ordem_exibicao: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ordem_exibicao'
    }
})

module.exports = ficha_termo;