const Sequelize = require('sequelize');
const database = require('../../databases/sq_producao');
const helper = require('../../utils/helper.util');

const ItemOperacao = database.define('itemoperacao', {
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
    operacao: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'OPERACAO'
    },

    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO'
    },
    tempo_prev: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '00:01:00',
        field: 'TEMPO_PREV'
    },
    cod_recurso: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 1,
        field: 'COD_RECURSO'
    },
    cod_celula_ter: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 1,
        field: 'COD_CELULA_TER'
    },
    ferramenta: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'FERRAMENTA'
    }
});

module.exports = ItemOperacao;
