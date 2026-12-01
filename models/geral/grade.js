const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const UnidadeMedida = require("../compra/unidade_medida");
//const FotoProduto = require("./foto_produto");
const Grupo = require("./grupo");
const Subgrupo = require("./subgrupo");
const Marca = require("./marca");
const Categoria = require("./categoria");
const UnidGrade = require("./unid_grade");
const TabelaPreco = require('../financeiro/tabela_preco');
const TabelaPrecoGrade = require('../compra/tabela_preco_grades');
const ClassFiscal = require('../geral/class_fiscal');
const Caracteristica = require('./caracteristica');
const CaracteristicasGrade = require('./caracteristicas_grade');
const ItensGrade = require('./itens_grade');
const Projeto = require('./projeto');
const ProjetosAtividade = require('./projetos_atividade');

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
        field: 'peso'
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
    id_projeto: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ID_PROJETO'
    },
    id_atividade: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ID_ATIVIDADE'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    integrar_wapstore: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'N',
        field: 'INTEGRAR_WAPSTORE'
    }
})

/*
Produto.hasMany(FotoProduto, { foreignKey: "produto" });
FotoProduto.belongsTo(Produto, {
    foreignKey: "produto",
});*/

Grupo.hasMany(Grade, { foreignKey: "grupo_id" });
Grade.belongsTo(Grupo, {
    foreignKey: "grupo_id",
    as: "grupo",
});

Subgrupo.hasMany(Grade, { foreignKey: "subgrupo_id" });
Grade.belongsTo(Subgrupo, {
    foreignKey: "subgrupo_id",
    as: "subgrupo",
});

Marca.hasMany(Grade, { foreignKey: "marca_id" });
Grade.belongsTo(Marca, {
    foreignKey: "marca_id",
    as: "marca",
});

Categoria.hasMany(Grade, { foreignKey: "categoria_id" });
Grade.belongsTo(Categoria, {
    foreignKey: "categoria_id",
    as: "categoria",
});

Grade.belongsToMany(UnidadeMedida, {
    through: UnidGrade,
    as: 'unidades',
    foreignKey: "grade",
});
UnidadeMedida.belongsToMany(Grade, {
    through: UnidGrade,
    as: 'unidades',
    foreignKey: "codunid",
});

Grade.belongsToMany(TabelaPreco, {
    through: TabelaPrecoGrade,
    as: 'tabelas',
    foreignKey: "grade",
});
TabelaPreco.belongsToMany(Grade, {
    through: TabelaPrecoGrade,
    as: 'tabelas',
    foreignKey: "tabela",
});

ClassFiscal.hasMany(Grade, { foreignKey: "class_fiscal_id" });
Grade.belongsTo(ClassFiscal, {
    foreignKey: "class_fiscal_id",
    as: "class_fiscal",
});

Grade.belongsToMany(Caracteristica, {
    through: CaracteristicasGrade,
    as: 'caracteristicas',
    foreignKey: "grade_id",
});
Caracteristica.belongsToMany(Grade, {
    through: CaracteristicasGrade,
    as: 'caracteristicas',
    foreignKey: "carac",
});

Grade.hasMany(ItensGrade, { foreignKey: "grade", as: "itens_grade" });
ItensGrade.belongsTo(Grade, {
    foreignKey: "grade",
    as: "itens_grade",
});

/*Grade.belongsToMany(CaracGrade, {
    through: ItensGrade,
    as: 'carac_grade',
    foreignKey: "grade",
});
CaracGrade.belongsToMany(Grade, {
    through: ItensGrade,
    as: 'carac_grade',
    foreignKey: "carac",
});*/

Projeto.hasMany(Grade, { foreignKey: "id_projeto" });
Grade.belongsTo(Projeto, {
    foreignKey: "id_projeto",
    as: "projeto",
});
ProjetosAtividade.hasMany(Grade, { foreignKey: "id_atividade" });
Grade.belongsTo(ProjetosAtividade, {
    foreignKey: "id_atividade",
    as: "projeto_atividade",
});

module.exports = Grade;