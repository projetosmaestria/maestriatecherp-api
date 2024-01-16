const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const UnidProd = database.define('unid_prod', {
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
    codunid: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CODUNID'
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PRODUTO'
    },
    item: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ITEM'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    sigla: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'SIGLA'
    },
    fracionavel: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: true,
        default: 'S',
        field: 'FRACIONAVEL'
    },
    fator_val: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'FATOR_VAL'
    },
    fator_qtde: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'FATOR_QTDE'
    },
    padr_ent: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: true,
        default: 'N',
        field: 'PADR_ENT'
    },
    padr_sai: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: true,
        default: 'N',
        field: 'PADR_SAI'
    },
    codigo_barras: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'CODIGO_BARRAS'
    }
})

module.exports = UnidProd;