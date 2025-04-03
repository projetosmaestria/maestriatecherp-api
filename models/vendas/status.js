const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const Status = database.define('cad_status', {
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
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    cor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'COR',
    },
    situacao: {
        type: Sequelize.STRING,
        allowNull: true,
        default: 'True',
        field: 'SITUACAO'
    },
    ordem: {
        type: Sequelize.INTEGER,
        field: 'ORDEM'
    },
    visivel_cliente_online: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        defaultValue: 'N',
        field: 'VISIVEL_CLIENTE_ONLINE',
    },
})

module.exports = Status;