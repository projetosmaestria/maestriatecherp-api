const Sequelize = require('sequelize');
const database = require('../../../databases/sq_publico');

const Filial = database.define('produto_webcontinental_filial', {
    id: {
        type:Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    produto_id: {
        type:Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'PRODUTO_ID'
    },
    empresa_id: {
        type:Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'EMPRESA_ID'
    },

    valor_saldo_fixo_webcontinental: {
        type:Sequelize.DECIMAL,
        allowNull: true,
        field: 'VALOR_SALDO_FIXO_WEBCONTINENTAL'
    },
    saldo_disponivel_webcontinental: {
        type:Sequelize.ENUM('CALCULADO','FIXO'),
        allowNull: false,
        default: 'CALCULADO',
        field: 'SALDO_DISPONIVEL_WEBCONTINENTAL'
    },
    sincroni_estoque_webcontinental: {
        type:Sequelize.ENUM('ESTOQUE_ATUAL','ESTOQUE_REAL','ESTOQUE_CUSTOMIZADO'),
        allowNull: false,
        default: 'ESTOQUE_ATUAL',
        field: 'SINCRONI_ESTOQUE_WEBCONTINENTAL'
    },
    webcontinental_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'WEBCONTINENTAL_ID'
    },
    integrar_webcontinental: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'INTEGRAR_WEBCONTINENTAL'
    },
    prazo_adicional: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'PRAZO_ADICIONAL'
    },
    webcontinental_ativo: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'WEBCONTINENTAL_ATIVO'
    },
    tipo_identificador: {
        type:Sequelize.ENUM('WEBCONTINENTAL_ID','SKU'),
        allowNull: false,
        default: 'N',
        field: 'WEBCONTINENTAL_ID'
    },
    integrado: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'INTEGRADO'
    },
})

module.exports = Filial;