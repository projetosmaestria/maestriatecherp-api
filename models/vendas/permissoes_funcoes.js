const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const PermissoesFuncoes = database.define('permissoes_funcoes', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            var id = this.getDataValue('id');
            return helper.verificarCodificarPk(id);
        }
    },
    permissoes_item_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PERMISSOES_ITEM_ID'
    },
    item_codigo: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ITEM_CODIGO'
    },
    item_nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ITEM_NOME'
    },
    item: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ITEM'
    },
    item_numero: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ITEM_NUMERO'
    },
    item_idx: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ITEM_IDX'
    },
    numero_linha_arquivo: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'NUMERO_LINHA_ARQUIVO'
    },
})

module.exports = PermissoesFuncoes;
