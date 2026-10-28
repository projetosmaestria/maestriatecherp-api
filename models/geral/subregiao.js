const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Subregiao = database.define('subregioes', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    regiao_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'REGIAO'
    },
    // Nulo ou 0 = sem vendedor
    vendedor_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'VENDEDOR_ID'
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'NOME',
    }
})

module.exports = Subregiao;
