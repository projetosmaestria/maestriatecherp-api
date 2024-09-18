const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Atividade = database.define('cad_ativ', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    cnae: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CNAE',
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME',
    }
})

module.exports = Atividade;


