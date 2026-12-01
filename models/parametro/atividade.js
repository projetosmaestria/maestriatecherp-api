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
    },
    // S = ativa, N = inativa (scripts_banco/script_atividades.sql); o desktop não lê
    ativo: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO',
    }
})

module.exports = Atividade;


