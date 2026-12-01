const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

// Cadastros > Serviços > Grupos (cad_sgru): grupo do cadastro de serviços (cad_serv.GRUPO)
const GrupoServico = database.define('cad_sgru', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            return helper.verificarCodificarPk(this.getDataValue('codigo'));
        }
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    no_site: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 'N',
        field: 'NO_SITE'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: '0',
        field: 'SINCRONIZADO'
    },
})

module.exports = GrupoServico;
