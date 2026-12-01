const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Subregiao = database.define('subregiao_cidades', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    subregiao_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SUBREGIAO_ID'
    },
    ibge: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'IBGE'
    },
    cidade: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'CIDADE',
    },
    uf: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'UF',
    }
})

module.exports = Subregiao;
