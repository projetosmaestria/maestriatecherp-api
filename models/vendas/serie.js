const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Serie = database.define('series', {    
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME',
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'FILIAL',
    },
    ult_nf: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'ULT_NF'
    }
})

module.exports = Serie;
