const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
//const UnidadeProduto = require("./unidade_produto");
//const FotoProduto = require("./foto_produto");

const Grade = database.define('grades', {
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
    grupo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'GRUPO',
    },
    subgrupo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SUBGRUPO'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO'
    },
    /*descr_reduz: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCR_REDUZ'
    },*/
    descricao_ecommerce: {
        type: Sequelize.STRING,
        field: 'DESCRICAO_ECOMMERCE'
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
    /*ult_fornecedor_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'ULT_FORNECEDOR'
    },
    ult_custo: {
        type: Sequelize.FLOAT,
        allowNull: false,
        default: 0,
        field: 'ULT_CUSTO'
    },*/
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
    aplicacao: {
        type: Sequelize.BLOB,
        allowNull: false,
        field: 'APLICACAO'
    },
    /*data_recad: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_RECAD'
    },
    data_lancamento: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_LANCAMENTO'
    },
    indexado: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defalut: 'N',
        field: 'INDEXADO'
    },*/
    peso: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'PESO'
    },
    /*destacar: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defalut: 'N',
        field: 'DESTACAR'
    },*/
    categoria_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'CATEGORIA'
    },
    /*estoque_min: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'ESTOQUE_MIN'
    },
    garantia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'GARANTIA'
    },
    volumes: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'VOLUMES'
    },*/
    tipo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'TIPO'
    },
    informacao_html: {
        type: Sequelize.BLOB,
        allowNull: true,
        field: 'INFORMACAO_HTML'
    },
    /*observacoes1: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'OBSERVACOES1'
    },
    observacoes2: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'OBSERVACOES2'
    },
    observacoes3: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'OBSERVACOES3'
    },
    origem: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        default: '0',
        field: 'ORIGEM'
    },
    produto_sem_gtin: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        default: 'S',
        field: 'PRODUTO_SEM_GTIN'
    },
    contr_lote_serie: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        default: 'N',
        field: 'CONTR_LOTE_SERIE'
    },
    genero_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'GENERO_ID'
    },*/
    class_fiscal_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'CLASS_FISCAL'
    },
    marca_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'MARCA'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    }
})

/*Produto.hasMany(UnidadeProduto, { foreignKey: "produto", as: "unidade_produto" });

UnidadeProduto.belongsTo(Produto, {
    foreignKey: "produto"
});

Produto.hasMany(FotoProduto, { foreignKey: "produto" });

FotoProduto.belongsTo(Produto, {
    foreignKey: "produto",
});*/

module.exports = Grade;
