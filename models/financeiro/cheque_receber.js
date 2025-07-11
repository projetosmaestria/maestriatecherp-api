const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const ChequeReceber = database.define('cheques', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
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
    banco: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'Banco'
    },
    agencia: {
        type: Sequelize.STRING,
        allowNull: false,
        field: "AGENCIA"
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
    data_baixa: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_BAIXA'
    },
    situacao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'SITUACAO'
    },
})

module.exports = ChequeReceber;