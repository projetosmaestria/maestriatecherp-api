const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const Permissoes = database.define('permissoes', {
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
    operacoes: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OPCOES'
    },
    colaborador: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'VENDEDOR'
    }
})

module.exports = Permissoes;