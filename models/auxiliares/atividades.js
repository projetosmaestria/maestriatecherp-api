const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Banco = database.define('projeto_atividade', {
    id_atividade: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID_ATIVIDADE'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    lig_id_projeto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'LIG_ID_PROJETO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
})

module.exports = Banco;