const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const FotoProduto = database.define('fotos_prod', {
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
        field: 'PRODUTO'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO'
    },
    seq: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SEQ'
    },
    foto: {
        type: Sequelize.BLOB,
        allowNull: true,
        field: 'FOTO'
    },
    plug4market: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        defaultValue: 'N',
        field: 'PLUG4MARKET',
    },
    api_sax: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        defaultValue: 'N',
        field: 'API_SAX',
    }
})

module.exports = FotoProduto;