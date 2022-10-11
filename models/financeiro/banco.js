const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Banco = database.define('bancos', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    }
})

module.exports = Banco;