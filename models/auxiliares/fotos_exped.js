const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const FotosExped = database.define('fotos_exped', {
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
    expedicao_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'EXPEDICAO_ID'
    },
    numero_nf: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'NUMERO_NF'
    },
    nome_arquivo: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME_ARQUIVO'
    }
})

module.exports = FotosExped;