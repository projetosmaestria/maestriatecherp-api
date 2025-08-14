const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const ChequePagar = database.define('che_emit', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    fornecedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FORNECEDOR'
    },
    cliente: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CLIENTE'
    },
    num_cheque: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NUM_CHEQUE'
    },
    conta: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CONTA'
    },
    vencimento: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'VENCIMENTO'
    },
    valor: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    situacao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'SITUACAO'
    },
    data_baixa: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_BAIXA'
    }
})

module.exports = ChequePagar;