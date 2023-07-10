const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const TabelaPreco = database.define('tab_precos', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'DESCRICAO',
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        default: '0000-00-00',
        field: 'DATA_CADASTRO',
    },
    padrao: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'PADRAO',
    },
    ativo: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'S',
        field: 'ATIVO',
    },
    consulta1: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'S',
        field: 'CONSULTA1',
    },
    consulta2: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'S',
        field: 'CONSULTA2',
    },
})

module.exports = TabelaPreco;