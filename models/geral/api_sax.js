const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const APISax = database.define('parametro_api_sax', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    token: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TOKEN'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO'
    },
    ativo: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        default: 'S',
        field: 'ATIVO'
    },
    permitir_todas_empresas: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        default: 'S',
        field: 'PERMITIR_TODAS_EMPRESAS'
    },
    permitir_sem_empresas: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        default: 'S',
        field: 'PERMITIR_SEM_EMPRESAS'
    },
    permitir_todas_marcas: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        default: 'S',
        field: 'PERMITIR_TODAS_MARCAS'
    },
    permitir_todos_fornecedores: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        default: 'S',
        field: 'PERMITIR_TODOS_FORNECEDORES'
    },
    permitir_todos_setores: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        default: 'S',
        field: 'PERMITIR_TODOS_SETORES'
    },
    situacoes_pedido_compra: {
        type: Sequelize.STRING,
        allowNull: true,
        default: 'AI',
        field: 'SITUACOES_PEDIDO_COMPRA'
    },
    situacoes_pedido_venda: {
        type: Sequelize.STRING,
        allowNull: true,
        default: 'AI',
        field: 'SITUACOES_PEDIDO_VENDA'
    },
    identificacao_produto: {
        type: Sequelize.ENUM('CODIGO','CODIGO_BARRAS','IDENTIFICACAO_1','IDENTIFICACAO_2'),
        allowNull: true,
        default: 'CODIGO',
        field: 'IDENTIFICACAO_PRODUTO'
    }
})

module.exports = APISax;