const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const ProdMovint = database.define('prod_movint', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            const id = this.getDataValue('id');
            return helper.verificarCodificarPk(id);
        }
    },
    codigo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CODIGO'
    },
    item: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'ITEM'
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'PRODUTO'
    },
    quantidade: {
        type: Sequelize.DECIMAL(16, 7),
        allowNull: false,
        defaultValue: 0.0000000,
        field: 'QUANTIDADE'
    },
    custo: {
        type: Sequelize.DECIMAL(16, 7),
        allowNull: false,
        defaultValue: 0.0000000,
        field: 'CUSTO'
    },
    unidade: {
        type: Sequelize.STRING(5),
        allowNull: true,
        field: 'UNIDADE'
    },
    tipo_mov: {
        type: Sequelize.ENUM('Q', 'T'),
        allowNull: false,
        defaultValue: 'Q',
        field: 'TIPO_MOV'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SINCRONIZADO'
    },
    ordem_producao_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ORDEM_PRODUCAO_ID'
    }
}, {
    tableName: 'prod_movint',
    timestamps: false,
    freezeTableName: true
});

module.exports = ProdMovint;
