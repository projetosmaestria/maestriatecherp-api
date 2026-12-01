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
    // Código COMPE com dígito (ex.: 001-9); '000-0' = sem banco (caixa, financeiro, transição)
    banco: {
        type: Sequelize.STRING(5),
        allowNull: false,
        defaultValue: '000-0',
        field: 'BANCO'
    },
    agencia: {
        type: Sequelize.STRING(10),
        allowNull: false,
        defaultValue: '',
        field: 'AGENCIA'
    },
    conta: {
        type: Sequelize.STRING(20),
        allowNull: false,
        defaultValue: '',
        field: 'CONTA'
    },
    titular: {
        type: Sequelize.STRING(100),
        allowNull: false,
        defaultValue: '',
        field: 'TITULAR'
    },
    tipo_conta: {
        type: Sequelize.ENUM('B','C','F','T'), //B = Bancária; C = Caixa; F = Financeiro; T = Transição
        allowNull: false,
        field: 'TIPO_CONTA'
    },
    // Saldos e configurações de impressão: mantidos pelo SAX desktop; na inclusão pela API valem os padrões do banco
    saldo_sistema: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'SALDO_SISTEMA'
    },
    saldo_conciliado: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'SALDO_CONCILIADO'
    },
    impressora: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'IMPRESSORA'
    },
    sexto_oitavo: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 'S',
        field: 'SEXTO_OITAVO'
    },
    condensado: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 'N',
        field: 'CONDENSADO'
    },
    negrito: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 'N',
        field: 'NEGRITO'
    },
    id_interna: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'ID_INTERNA'
    },
    ativa: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 'S',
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