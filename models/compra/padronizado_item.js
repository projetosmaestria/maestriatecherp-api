const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const PadronizadoItem = database.define('ite_padr', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    padronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'PADRONIZADO',
    },
    seq: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SEQ',
    },
    prod_serv: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'PROD_SERV',
    },
    quantidade: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'QUANTIDADE',
    },
    tabela_precos: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TABELA_PRECOS',
    },
    valor_unitario: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'VALOR_UNITARIO',
    },
    unidade: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'UNIDADE',
    },
    valor_subtotal: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'VALOR_SUBTOTAL',
    },
    percentual_desconto: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'PERCENTUAL_DESCONTO',
    },
    valor_desconto: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'VALOR_DESCONTO',
    },
    valor_total: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'VALOR_TOTAL',
    },
})

module.exports = PadronizadoItem;