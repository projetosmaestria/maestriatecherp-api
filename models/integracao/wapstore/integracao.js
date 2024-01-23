const Sequelize = require('sequelize');
const database = require('../../../databases/sq_principal');
const SetorEstoq = require('./setor_estoq');

const Integracao = database.define('integracao_wapstore', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    empresa_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'EMPRESA_ID'
    },
    ativo: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        default: 'N',
        field: 'ATIVO'
    },
    url: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'URL'
    },
    token: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'TOKEN'
    },
    senha: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'SENHA'
    },
    authorization_token: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'AUTHORIZATION_TOKEN'
    },
    validade_authorization_token: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'VALIDADE_AUTHORIZATION_TOKEN'
    },
    tabela_preco_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TABELA_PRECO_ID'
    },
    tabela_preco_especial_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TABELA_PRECO_ESPECIAL_ID'
    },
    caracteristica_largura_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CARACTERISTICA_LARGURA_ID'
    },
    integrar_produto: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        default: 'N',
        field: 'INTEGRAR_PRODUTO'
    },
    integrar_grade: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        default: 'N',
        field: 'INTEGRAR_GRADE'
    }
});

Integracao.hasMany(SetorEstoq, { foreignKey: "integracao_wapstore_id", as: "setor_estoq" });
SetorEstoq.belongsTo(Integracao, {
    foreignKey: "integracao_wapstore_id",
    as: "setor_estoq",
});

module.exports = Integracao;