const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const Produto = require('../compra/produto');

const ItensGrade = database.define('itens_grade', {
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
    valor: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'VALOR'
    },
    grade: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'GRADE'
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PRODUTO'
    },
    carac: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CARAC'
    }
})

Produto.hasMany(ItensGrade, { foreignKey: "produto", as: "cad_prod" });
ItensGrade.belongsTo(Produto, {
    foreignKey: "produto",
    as: "cad_prod",
});

module.exports = ItensGrade;