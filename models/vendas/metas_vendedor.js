const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Metas = require('./metas');

// Define a estrutura da tabela de metas por vendedor no Sequelize
const MetasVendedor = database.define('metas_vendedor', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    lig_id_meta: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'LIG_ID_META',
    },
    lig_id_vendedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'LIG_ID_VENDEDOR',
    },
    valor_meta: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0.00,
        field: 'VALOR_META',
    }
}, {
    tableName: 'metas_vendedor',
    timestamps: false
});

// Associa os relacionamentos entre a meta principal e o vendedor
Metas.hasMany(MetasVendedor, { foreignKey: 'lig_id_meta', sourceKey: 'id_meta', as: 'vendedores' });
MetasVendedor.belongsTo(Metas, { foreignKey: 'lig_id_meta', targetKey: 'id_meta', as: 'meta' });

module.exports = MetasVendedor;
