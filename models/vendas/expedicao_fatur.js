const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const ExpedicaoFatur = database.define('fatur_exped', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    faturamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FATUR',
    },
    expedicao: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'EXPED',
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SINCRONIZADO',
    },
    sequencia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SEQUENCIA',
    },
})

module.exports = ExpedicaoFatur;