const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Enderecamento = require('./enderecamento');
const Produto = require('../compra/produto');

const VinculoProdEnderRequisicao = database.define('vinculo_prod_ender_requisicao', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'id'
    },
    enderecamento_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'enderecamento_id'
    },
    produto_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'produto_id'
    },
    data_requisicao: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: Sequelize.NOW,
        field: 'data_requisicao'
    },
    situacao: {
        type: Sequelize.ENUM('P', 'F'),
        allowNull: false,
        defaultValue: 'P',
        field: 'situacao'
    },
    usuario_pedido_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'usuario_pedido_id'
    },
    usuario_finalizacao_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'usuario_finalizacao_id'
    },
    data_finalizacao: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'data_finalizacao'
    }
}, {
    tableName: 'vinculo_prod_ender_requisicao',
    timestamps: false
});

VinculoProdEnderRequisicao.belongsTo(Enderecamento, { foreignKey: 'enderecamento_id', as: 'enderecamento' });

// As tabelas do endereçamento são criadas e ajustadas por scripts_banco/script_enderecamento.sql: o
// sync({ alter: true }) que rodava a cada empresa (ALTER TABLE nas bases dos clientes sem controle) saiu.

module.exports = VinculoProdEnderRequisicao;

