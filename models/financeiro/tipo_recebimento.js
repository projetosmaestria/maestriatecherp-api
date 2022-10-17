const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');
const Hashids = require("hashids/cjs");

const TipoReceb = database.define('tip_rece', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            var codigo = this.getDataValue('codigo');
            var hashids = new Hashids(process.env.SECRET, 30);
            return hashids.encode(codigo);
        }
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FILIAL',
        get: function () {
            var filial = this.getDataValue('filial');
            var hashids = new Hashids(process.env.SECRET, 30);
            return hashids.encode(filial);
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
    }
})

module.exports = TipoReceb;