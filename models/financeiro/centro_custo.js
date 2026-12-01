const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Fornecedor = require('../compra/fornecedor');

const CentroCusto = database.define('centro_custo', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    data_alteracao: {
        type: Sequelize.DATEONLY,
        field: 'DATA_ALTERACAO'
    }
})

// CentroCusto.hasMany(Fornecedor, { as: 'fornecedores', foreignKey: "centro_custo" });
// Fornecedor.belongsTo(CentroCusto, { foreignKey: "centro_custo" });

module.exports = CentroCusto;