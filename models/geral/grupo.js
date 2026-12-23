const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const Subgrupo = require("./subgrupo");

const Grupo = database.define('cad_pgru', {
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
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    ativo: {
        type: Sequelize.ENUM(['S','N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    nome_reduzido: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'NOME_REDUZIDO'
    },
    categoria_produto_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CATEGORIA_PRODUTO_ID'
    },
    // Enviar às integrações de loja virtual/marketplace (desktop: "Site")
    no_site: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: true,
        defaultValue: 'N',
        field: 'NO_SITE'
    },
    // Produtos do grupo geram lote de produção (PPCP)
    gerar_loteproducao: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: true,
        defaultValue: 'N',
        field: 'GERAR_LOTEPRODUCAO'
    },
    // Dias necessários para comprar os produtos do grupo (data esperada das solicitações); nulo = parâmetro da empresa
    tempo_compra_dias: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TEMPO_COMPRA_DIAS'
    },
    // Código externo no Xkey Marketplace (só aparece na tela com a integração ligada)
    plug4market_id: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'PLUG4MARKET_ID'
    }
})

Grupo.hasMany(Subgrupo, { foreignKey: "cod_grupo" });

Subgrupo.belongsTo(Grupo, {
    foreignKey: "cod_grupo",
    as: "grupo",
});

module.exports = Grupo;