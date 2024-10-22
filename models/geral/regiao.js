const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Regiao = database.define('regioes', {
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
        default: '',
        field: 'NOME',
    }
})

module.exports = Regiao;
