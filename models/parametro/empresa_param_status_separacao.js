const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const EmpresaParamStatusSeparacao = database.define('empresa_param_status_separacao', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'id'
    },
    empresa_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'empresa_id'
    },
    status_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'status_id'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: Sequelize.NOW,
        field: 'data_cadastro'
    }
}, {
    tableName: 'empresa_param_status_separacao',
    timestamps: false
});

module.exports = EmpresaParamStatusSeparacao;
