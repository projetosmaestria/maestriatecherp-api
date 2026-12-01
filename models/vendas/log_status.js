const Sequelize = require('sequelize');
const database = require('../../databases/sq_xlog');

const LogStatus = database.define('log_status', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    id_status: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'STATUS'
    },
    orcamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'ORC_OS_PED'
    },
    apelido: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'APELIDO'
    },
    computador: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'COMPUTADOR'
    },
    data: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA'
    },
    hora: {
        type: Sequelize.TIME,
        allowNull: true,
        field: 'HORA'
    },
    historico: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'HISTORICO'
    },
})

module.exports = LogStatus;