const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Enderecamento = require('./enderecamento');
const Produto = require('../compra/produto');

const VinculoProdEnderecamento = database.define('vinculo_prod_enderecamento', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'codigo'
    },
    enderecamento_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'enderecamento_id'
    },
    produto_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'produto_id'
    },
    qtd_minima: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'qtd_minima'
    },
    qtd_maxima: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'qtd_maxima'
    }
}, {
    tableName: 'vinculo_prod_enderecamento',
    timestamps: false
});

// Associações
VinculoProdEnderecamento.belongsTo(Enderecamento, { foreignKey: 'enderecamento_id', as: 'enderecamento' });
VinculoProdEnderecamento.belongsTo(Produto, { foreignKey: 'produto_id', as: 'produto' });

module.exports = VinculoProdEnderecamento;
