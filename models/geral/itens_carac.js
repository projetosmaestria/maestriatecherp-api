const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const ItensCarac = database.define('itens_carac', {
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
    item: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ITEM'
    },
    carac: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CARAC'
    },
    wapstore_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'WAPSTORE_ID'
    }
})

module.exports = ItensCarac;