const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const Device = database.define('device', {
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
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    modelo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '0',
        field: 'MODELO_ID'
    },
    cliente_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '0',
        field: 'CLIENTE_ID'
    },
    imei: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'IMEI'
    },
    icc: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 'S',
        field: 'ICC'
    },
    telefone: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'TELEFONE'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: '0000-00-00',
        field: 'DATA_CADASTRO'
    },
    status: {
        type: Sequelize.ENUM(['ATIVO', 'INATIVO']),
        allowNull: true,
        field: 'STATUS'
    },
})

module.exports = Device;