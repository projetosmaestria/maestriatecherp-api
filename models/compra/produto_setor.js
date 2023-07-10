const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const ProdutoSetor = database.define('prod_setor', {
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
        allowNull: false,
        default: 0,
        field: 'PRODUTO',
    },
    setor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SETOR',
    },
    estoque: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'ESTOQUE'
    },
    local_produto: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'LOCAL_PRODUTO'
    },
    id_unid_prod: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ID_UNID_PROD',
    },
    fator_qtde: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        default: 0,
        field: 'FATOR_QTDE',
    },
    estoque_minimo: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        default: 0,
        field: 'ESTOQUE_MINIMO',
    },
})

module.exports = ProdutoSetor;
