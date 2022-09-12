const Sequelize = require('sequelize');
const database = require('../databases/sq_principal');

const PedidoItem = database.define('pro_orca', {
    CODIGO: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true
    },
    ORCAMENTO: {
        type: Sequelize.INTEGER,
        allowNull: false
    },
    SEQUENCIA: {
        type: Sequelize.INTEGER,
        allowNull: false
    },
    PRODUTO: {
        type: Sequelize.INTEGER,
        allowNull: false
    }
})

/*PedidoItem.associate = (model) => {
    PedidoItem.belongsToMany(Pedido, {
        foreignKey: "ORCAMENTO"
    });
};
PedidoItem.belongsToMany(Pedido, {
    foreignKey: 'ORCAMENTO',
});*/

module.exports = PedidoItem;