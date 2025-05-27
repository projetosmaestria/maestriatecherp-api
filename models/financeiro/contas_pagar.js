const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const ContasPagar = database.define('ct_pagar', {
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
    documento: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DOCUMENTO'
    },
    fornecedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FORNECEDOR'
    },
    comparador: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'COMPRADOR'
    },
    valor: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR'
    },
    vencimento: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'VENCIMENTO'
    },
    historico: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'HISTORICO'
    },
    centro_custo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CENTRO_CUSTO'
    },
    serie: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SERIE'
    },
    depart: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SERIE'
    },
    valor_pago: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'VALOR_PAGO'
    },
    data_pagamento: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_PGTO'
    },
    parcial: {
        type: Sequelize.CHAR,
        allowNull: false,
        default: 'N',
        field: 'PARCIAL'
    },
    perc_mult: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'PERC_MULTA'
    },
    perc_juros: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'PERC_JUROS'
    },
    data_lancamento: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_LANCAMENTO'
    },    
    desconto: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'DESCONTO'
    },
    juros: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'JUROS'
    },
    tipo_pagamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'TIPO_PAGAMENTO'
    },
})

module.exports = ContasPagar;