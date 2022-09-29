const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const Hashids = require("hashids/cjs");

const Produto = database.define('cad_prod', {    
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
    grade: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'GRADE',
    },
    grupo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'GRUPO',
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO'
    },
    descr_reduz: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCR_REDUZ'
    },
    num_fabricante: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NUM_FABRICANTE'
    },
    num_original: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NUM_ORIGINAL'
    },
    outro_cod: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'OUTRO_COD'
    },
    local_produto: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'LOCAL_PRODUTO'
    },
    ult_fornecedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'ULT_FORNECEDOR'
    },
    ult_fatur: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'ULT_FATUR'
    },
    ult_compra: {
        type: Sequelize.DATE,
        allowNull: false,
        default: '0000-00-00',
        field: 'ULT_COMPRA'
    },
    ult_recalc: {
        type: Sequelize.DATE,
        allowNull: false,
        default: '0000-00-00',
        field: 'ULT_RECALC'
    },
    ult_custo: {
        type: Sequelize.FLOAT,
        allowNull: false,
        default: 0,
        field: 'ULT_CUSTO'
    },
    custo_medio: {
        type: Sequelize.FLOAT,
        allowNull: false,
        default: 0,
        field: 'CUSTO_MEDIO'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    data_recad: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_RECAD'
    },
    data_lancamento: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_LANCAMENTO'
    },
    ativo: {
        type: Sequelize.ENUM(['S','N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    }
})

module.exports = Produto;
