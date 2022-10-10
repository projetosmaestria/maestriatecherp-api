const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Hashids = require("hashids/cjs");
const Empresa = require('../parametro/empresa');

const Setor = database.define('setores', {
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
        },
        set: function (value) {
            var hashids = new Hashids(process.env.SECRET, 30);
            this.setDataValue('filial', hashids.decode(value));
        }
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    padrao_venda: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'PADRAO_VENDA'
    },
    padrao_compra: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'PADRAO_COMPRA'
    },
    padrao_producao: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'PADRAO_PRODUCAO'
    },
    est_atual: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'EST_ATUAL',
        get: function () {
            var est_atual = this.getDataValue('est_atual');
            return (est_atual == "X") ? "S" : "N";
        },
        set: function (value) {
            this.setDataValue('est_atual', (value == "S") ? "X" : "");
        }
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    estoque_real_vendas: {
        type: Sequelize.ENUM(['S','N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ESTOQUE_REAL_VENDAS'
    },
    considerar_necessidade_compra: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'CONSIDERAR_NECESSIDADE_COMPRA'
    },
    ativo: {
        type: Sequelize.ENUM(['S','N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    }
})

Empresa.hasMany(Setor, { foreignKey: "filial" });

Setor.belongsTo(Empresa, {
    foreignKey: "filial",
});

module.exports = Setor;
