const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Parcela = database.define('par_orca', {    
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    orcamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'ORCAMENTO'
    },
    parcela: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'PARCELA'
    },
    valor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'VALOR'
    },
    vencimento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'VENCIMENTO'
    },
    tipo_receb: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'TIPO_RECEB'
    },
    ordem_fatur: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'ORDEM_FATUR'
    },
    faturado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'FATURADO'
    },
    valordescontopontualidade: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'VALORDESCONTOPONTUALIDADE'
    },
    carenciadescontopontualidade: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'CARENCIADESCONTOPONTUALIDADE'
    },
    tipovalordescontopontualidade: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'TIPOVALORDESCONTOPONTUALIDADE'
    },
    tipo_condicao_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'TIPO_CONDICAO_ID'
    },
})

module.exports = Parcela;
