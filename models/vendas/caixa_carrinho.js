const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const CaixaCarrinho = database.define('caixa_carrinho', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'id'
    },
    empresa_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'empresa_id'
    },
    codigo: {
        type: Sequelize.STRING(100),
        allowNull: false,
        field: 'codigo'
    },
    nome: {
        type: Sequelize.STRING(150),
        allowNull: false,
        field: 'nome'
    },
    situacao: {
        type: Sequelize.ENUM('LIVRE', 'EM_USO', 'MANUTENCAO'),
        allowNull: false,
        defaultValue: 'LIVRE',
        field: 'situacao'
    },
    usuario_atual_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'usuario_atual_id'
    },
    pedido_atual_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'pedido_atual_id'
    },
    data_vinculo: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'data_vinculo'
    },
    ativo: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'S',
        field: 'ativo'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: Sequelize.NOW,
        field: 'data_cadastro'
    },
    data_alteracao: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: Sequelize.NOW,
        field: 'data_alteracao'
    }
}, {
    tableName: 'caixa_carrinho',
    timestamps: false
});

module.exports = CaixaCarrinho;
