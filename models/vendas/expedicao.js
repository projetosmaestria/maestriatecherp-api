const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Expedicao = database.define('expedicoes', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    data_hora_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_HORA_CADASTRO'
    },
    data_hora_expedicao: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_HORA_EXPEDICAO'
    },
    data_hora_separacao: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_HORA_SEPARACAO'
    },
    data_hora_inicio: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_HORA_INICIO'
    },
    data_hora_termino: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_HORA_TERMINO'
    },
    data_hora_cancelamento: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_HORA_CANCEL'
    },
    responsavel: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'RESPONSAVEL'
    },
    transportadora: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'TRANSPORTADORA'
    },
    veiculo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'VEICULO'
    },
    situacao: {
        type: Sequelize.ENUM('A','E'),
        allowNull: false,
        default: 'A',
        field: 'SITUACAO'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SINCRONIZADO'
    },
    caracteristica_peso: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CARACTERISTICA_PESO'
    },
    caracteristica_volume: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CARACTERISTICA_VOLUME'
    },
    vendedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'VENDEDOR'
    },
    situacao_separacao: {
        type: Sequelize.ENUM('N','P','I'),
        allowNull: false,
        default: 'N',
        field: 'SIT_SEPAR'
    },
    data_inicio_separacao: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'DATA_INICIO_SEPARACAO'
    }
})

module.exports = Expedicao;