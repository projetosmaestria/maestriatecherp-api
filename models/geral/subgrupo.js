const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const Subgrupo = database.define('subgrupos', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            var codigo = this.getDataValue('id');
            return helper.verificarCodificarPk(codigo);
        }
    },
    codigo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CODIGO'
    },
    cod_grupo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'COD_GRUPO',
        get: function () {
            var cod_grupo = this.getDataValue('cod_grupo');
            return helper.verificarCodificarPk(cod_grupo);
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
    descricao_reduzida: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO_REDUZIDA'
    },
    // Enviar às integrações de loja virtual/marketplace (desktop: "Site")
    no_site: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: true,
        defaultValue: 'N',
        field: 'NO_SITE'
    },
    // Código externo no Xkey Marketplace (só aparece na tela com a integração ligada)
    plug4market_id: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'PLUG4MARKET_ID'
    }
});

module.exports = Subgrupo;