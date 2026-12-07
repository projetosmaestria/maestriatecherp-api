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
    ult_nf: {
            type: Sequelize.INTEGER,
            allowNull: false,
            default: 0,
            field: 'ULT_NF'
        },
    // Tipo de numeração (0 automática, 1 pelo pedido, 2 automática e editável, 3 digitada) e origem (P própria, T terceiros)
    num_auto: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'NUM_AUTO'
    },
    origem: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'ORIGEM'
    },
})

module.exports = Series;