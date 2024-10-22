const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ClienteContato = database.define('cli_cont', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    cliente_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CLIENTE'
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 0,
        field: 'NOME'
    },
    telefone: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 0,
        field: 'TELEFONE'
    },
    email: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 0,
        field: 'EMAIL'
    },
    observacoes: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 0,
        field: 'OBSERVACOES'
    }
});

module.exports = ClienteContato;