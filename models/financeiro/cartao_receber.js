const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const CartaoReceber = database.define('cartao_mvtos', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    conta: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CONTA'
    },
    cartao: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CARTAO'
    },
    doc_cartao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DOC_CARTAO'
    },
    valor_bruto: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_BRUTO'
    },
    valor_liq: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_LIQ'
    },
    cliente: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CLIENTE'
    },
    data_credito: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CREDITO'
    },
    data_lancamento: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_LANCAMENTO'
    },
    baixado: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        default: 'N',
        field: 'BAIXADO'
    },
    juros: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'JUROS'
    },
    parcela: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PARCELA'
    },
})

module.exports = CartaoReceber;