const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const TabelaPrecoCliente = database.define('tabprecos_cliente', {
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
    cliente: {
        type: Sequelize.NUMBER,
        allowNull: false,
        field: 'CLIENTE',
        get: function () {
            var codigo = this.getDataValue('cliente');
            return helper.verificarCodificarPk(codigo);
        }
    },
    cod_tabela: {
        type: Sequelize.NUMBER,
        allowNull: false,
        field: 'COD_TABELA',
        get: function () {
            var codigo = this.getDataValue('cod_tabela');
            return helper.verificarCodificarPk(codigo);
        }
    },
    padrao: {
        type: Sequelize.ENUM("S","N"),
        allowNull: false,
        defaultValue: "N",
        field: 'PADRAO',
    },
})

module.exports = TabelaPrecoCliente;