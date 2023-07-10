const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const UnidadeMedida = database.define('cad_unid', {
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
    sigla: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'SIGLA',
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    sigla_unidade_tributaria: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'SIGLA_UNIDADE_TRIBUTARIA'
    },
    descricao_unidade_tributaria: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO_UNIDADE_TRIBUTARIA'
    },
    tipo_medida: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TIPO_MEDIDA'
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
})

module.exports = UnidadeMedida;
