const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Enderecamento = require('./enderecamento');
const Produto = require('../compra/produto');

const EnderecamentoProduto = database.define('enderecamento_produto', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'codigo'
    },
    id_enderecamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'id_enderecamento'
    },
    id_produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'id_produto'
    }
}, {
    tableName: 'enderecamento_produto',
    timestamps: false
});

// Associações
EnderecamentoProduto.belongsTo(Enderecamento, { foreignKey: 'id_enderecamento', as: 'enderecamento' });
EnderecamentoProduto.belongsTo(Produto, { foreignKey: 'id_produto', as: 'produto' });

module.exports = EnderecamentoProduto;
