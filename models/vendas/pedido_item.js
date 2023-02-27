const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
//const Pedido = require('./pedido')

const PedidoItem = database.define('pro_orca', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            var codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    orcamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ORCAMENTO',
        get: function () {
            var orcamento = this.getDataValue('orcamento');
            return helper.verificarCodificarPk(orcamento);
        }
    },
    sequencia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SEQUENCIA',
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'PRODUTO',
    },
    grade: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'GRADE',
    },
    padronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'PADRONIZADO',
    },
    complemento: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'COMPLEMENTO',
    },
    unidade: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'UNIDADE',
    },
    item_unid: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 1,
        field: 'ITEM_UNID',
    },
    quantidade: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'QUANTIDADE',
    },
    unitario: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'UNITARIO',
    },
    desconto: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'DESCONTO',
    },
    total_liq: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'TOTAL_LIQ',
    },
    frete: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'FRETE',
    },
    peso: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        default: 0,
        field: 'PESO',
    },
})

// Pedido.hasMany(PedidoItem, { foreignKey: "orcamento" });

// PedidoItem.belongsTo(Pedido, {
//     foreignKey: "orcamento",
//     as: "pedido",
// });

module.exports = PedidoItem;