const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const UnidadeProduto = require("./unidade_produto");

const Produto = database.define('cad_prod', {    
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
        type: Sequelize.DATEONLY,
        allowNull: false,
        default: '0000-00-00',
        field: 'ULT_COMPRA'
    },
    ult_recalc: {
        type: Sequelize.DATEONLY,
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
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    data_recad: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_RECAD'
    },
    data_lancamento: {
        type: Sequelize.DATEONLY,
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

Produto.hasMany(UnidadeProduto, { foreignKey: "produto", as: "unidade_produto" });

UnidadeProduto.belongsTo(Produto, {
    foreignKey: "produto"
});

module.exports = Produto;
