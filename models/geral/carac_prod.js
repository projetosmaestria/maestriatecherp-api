const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const CaracProd = database.define('carac_prod', {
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
    produto: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PRODUTO'
    },
    carac: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CARAC'
    },
    valor: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'VALOR'
    }
})

module.exports = CaracProd;