const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Series = database.define('series', {
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FILIAL',
    },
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
        field: 'NOME'
    },
    serie: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'SERIE'
    },
    modelo: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'MODELO'
    },
})

module.exports = Series;