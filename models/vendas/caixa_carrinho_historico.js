const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const CaixaCarrinhoHistorico = database.define('caixa_carrinho_historico', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'id'
    },
    caixa_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'caixa_id'
    },
    empresa_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'empresa_id'
    },
    usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'usuario_id'
    },
    pedido_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'pedido_id'
    },
    data_inicio: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'data_inicio'
    },
    data_fim: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'data_fim'
    },
    status: {
        type: Sequelize.STRING(30),
        allowNull: false,
        defaultValue: 'FINALIZADO',
        field: 'status'
    },
    observacao: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'observacao'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: Sequelize.NOW,
        field: 'data_cadastro'
    }
}, {
    tableName: 'caixa_carrinho_historico',
    timestamps: false
});

module.exports = CaixaCarrinhoHistorico;
