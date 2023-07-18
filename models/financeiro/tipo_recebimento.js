const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');

const TipoReceb = database.define('tip_rece', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        // get: function () {
        //     var codigo = this.getDataValue('codigo');
        //     return helper.verificarCodificarPk(codigo);
        // }
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FILIAL',
        get: function () {
            var filial = this.getDataValue('filial');
            return helper.verificarCodificarPk(filial);
        }
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    tipo_juros: {
        type: Sequelize.ENUM(['C', 'S']),
        allowNull: false,
        defaultValue: 'S',
        field: 'TIPO_JUROS'
    },
    juros: {
        type: Sequelize.DECIMAL(5, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'JUROS'
    },
    multa: {
        type: Sequelize.DECIMAL(5, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'MULTA'
    },
    dinheiro: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'N',
        field: 'DINHEIRO'
    },
    cobranca: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'N',
        field: 'COBRANCA'
    },
    conta: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CONTA'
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

module.exports = TipoReceb;