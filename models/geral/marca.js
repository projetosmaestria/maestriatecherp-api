const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const Marca = database.define('cad_pmar', {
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
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    // Enviar às integrações de loja virtual/marketplace (desktop: "Site")
    no_site: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: true,
        defaultValue: 'N',
        field: 'NO_SITE'
    },
    // Códigos nas integrações (só aparecem na tela com a integração ligada)
    wapstore_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'WAPSTORE_ID'
    },
    vtex_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'VTEX_ID'
    }
})

module.exports = Marca;