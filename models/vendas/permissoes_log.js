const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const PermissoesLog = database.define('permissoes_log', {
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
    vendedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'VENDEDOR'
    },
    alterado_pelo_vendedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'ALTERADO_PELO_VENDEDOR'
    },
    opcoes: {
        type: Sequelize.STRING(7),
        allowNull: false,
        defaultValue: '',
        field: 'OPCOES'
    },
    opcoes_excluida: {
        type: Sequelize.STRING(7),
        allowNull: true,
        field: 'OPCOES_EXCLUIDA'
    },
    opcoes_incluida: {
        type: Sequelize.STRING(7),
        allowNull: true,
        field: 'OPCOES_INCLUIDA'
    },
    modulo_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'MODULO_ID'
    },
    data: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'DATA'
    },
    grupo_usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'GRUPO_USUARIO_ID'
    }
});

module.exports = PermissoesLog;
