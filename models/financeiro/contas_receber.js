const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const ContasReceber = database.define('ct_receb', {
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
    cliente: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CLIENTE'
    },
    centro_custo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CENTRO_CUSTO'
    },
    parcela_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PARCELA_ID'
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
    tipo_recebimento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'TIPO_RECEBIMENTO'
    },
    competencia: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'COMPETENCIA'
    },
    impres_duplic: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'IMPRES_DUPLIC'
    },
    impresso: {
        type: Sequelize.CHAR,
        allowNull: false,
        default: 'N',
        field: 'IMPRESSO'
    },
    em_remessa: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'EM_REMESSA'
    },
    parcial: {
        type: Sequelize.CHAR,
        allowNull: false,
        default: 'N',
        field: 'PARCIAL'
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
    acrescimo: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'ACRESCIMO'
    },
    parcela: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PARCELA'
    }
})

module.exports = ContasReceber;