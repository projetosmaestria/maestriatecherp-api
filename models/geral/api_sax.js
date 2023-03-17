const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const APISax = database.define('parametro_api_sax', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    token: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TOKEN'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO'
    },
    ativo: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        default: 'S',
        field: 'ATIVO'
    }
})

module.exports = APISax;