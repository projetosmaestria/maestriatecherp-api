const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const contasMovimento = database.define('ct_mvto', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FILIAL'
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    banco: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'BANCO'
    },
    agencia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'AGENCIA'
    },
    conta: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'CONTA'
    },
    titular: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'TITULAR'
    },
    tipo_conta: {
        type: Sequelize.ENUM('B','C','F','T'), //B = Bancária; C = Caixa; F = Financeiro; T = Transição
        allowNull: false,
        field: 'TIPO_CONTA'
    },
    saldo_sistema: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'SALDO_SISTEMA'
    },
    saldo_conciliado: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'SALDO_CONCILIADO'
    },
    impressora: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'IMPRESSORA'
    },
    sexto_oitavo: {
        type: Sequelize.STRING,
        allowNull: true,
        default: 'S',
        field: 'SEXTO_OITAVO'
    },
    condensado: {
        type: Sequelize.STRING,
        allowNull: true,
        default: 'N',
        field: 'CONDENSADO'
    },
    negrito: {
        type: Sequelize.STRING,
        allowNull: false,
        default: 'N',
        field: 'NEGRITO'
    },
    id_interna: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: '0',
        field: 'ID_INTERNA'
    },
    ativa: {
        type: Sequelize.STRING,
        allowNull: true,
        default: 'S',
        field: 'ATIVA'
    },
    open_finance: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
        field: 'OPEN_FINANCE'
    },
    openfinance_hash: {
        type: Sequelize.STRING(255),
        allowNull: true,
        field: 'OPENFINANCE_HASH'
    },
    openfinance_id: {
        type: Sequelize.STRING(255),
        allowNull: true,
        field: 'OPENFINANCE_ID'
    },
})

module.exports = contasMovimento;