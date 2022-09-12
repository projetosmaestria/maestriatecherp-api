const Sequelize = require('sequelize');
const database = require('../databases/sq_principal');

const Pedido = database.define('cad_orca', {
    CODIGO: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true
    },
    STATUS: {
        type: Sequelize.INTEGER,
        allowNull: false
    },
    COD_EXTERNO: {
        type: Sequelize.STRING
    },
    SITUACAO: {
        type: Sequelize.STRING
    }
})

/*Pedido.associate = (model) => {
    Pedido.hasMany(PedidoItem, {
        foreignKey: "ORCAMENTO"
    });
};*/

//Pedido.hasMany(PedidoItem, { foreignKey: 'ORCAMENTO' });

module.exports = Pedido;