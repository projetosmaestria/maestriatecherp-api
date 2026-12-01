const Sequelize = require('sequelize');
const database = require('../../databases/sq_producao');
const helper = require('../../utils/helper.util');

const Operacoes = database.define('operacoes', {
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
    cod_produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'COD_PRODUTO'
    },
    roteiro: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 1,
        field: 'ROTEIRO'
    },
    setor: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 1,
        field: 'SETOR'
    }
});

module.exports = Operacoes;
