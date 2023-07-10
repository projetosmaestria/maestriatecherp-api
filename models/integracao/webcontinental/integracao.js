const Sequelize = require('sequelize');
const database = require('../../../databases/sq_principal');

const Integracao = database.define('integracao_webcontinental', {
    id: {
        type:Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    empresa_id: {
        type:Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'EMPRESA_ID'
    },
    ativo: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'ATIVO'
    },
    integracao_automatica: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'INTEGRACAO_AUTOMATICA'
    },
    integrar_preco_produto: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'INTEGRAR_PRECO_PRODUTO'
    },
    pedido_enviado_ao_faturar: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'PEDIDO_ENVIADO_AO_FATURAR'
    },
    integrar_estoque: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'INTEGRAR_ESTOQUE'
    },  
    token: {
        type:Sequelize.STRING,
        allowNull: true,
        field: 'TOKEN'
    },  
    codigo_referencia: {
        type:Sequelize.STRING,
        allowNull: true,
        field: 'CODIGO_REFERENCIA'
    },
    url: {
        type:Sequelize.STRING,
        allowNull: true,
        field: 'URL'
    },
    tabela_preco_produto_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'TABELA_PRECO_PRODUTO_ID'
    },
    
    largura_embalado_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'LARGURA_EMBALADO_ID'
    },
    altura_embalado_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'ALTURA_EMBALADO_ID'
    },
    profundidade_embalado_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'PROFUNDIDADE_EMBALADO_ID'
    },  
    largura_montado_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'LARGURA_MONTADO_ID'
    },
    altura_montado_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'ALTURA_MONTADO_ID'
    },
    profundidade_montado_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'PROFUNDIDADE_MONTADO_ID'
    },  
    peso_montado_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'PESO_MONTADO_ID'
    },  
    
    vinculo_produto_sku: {
        type:Sequelize.ENUM('CODIGO','IDENTIFICACAO_1','IDENTIFICACAO_2'),
        allowNull: false,
        default: 'CODIGO',
        field: 'VINCULO_PRODUTO_SKU'
    },
    formula_estoque: {
        type:Sequelize.STRING,
        allowNull: true,
        field: 'FORMULA_ESTOQUE'
    },
    sincronizar_estoque: {
        type:Sequelize.ENUM('ESTOQUE_ATUAL','ESTOQUE_REAL','ESTOQUE_CUSTOMIZADO'),
        allowNull: false,
        default: 'ESTOQUE_ATUAL',
        field: 'SINCRONIZAR_ESTOQUE'
    },
    buscar_produto_codigo_interno: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'BUSCAR_PRODUTO_CODIGO_INTERNO'
    },
    peso_produto_pedido: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'PESO_PRODUTO_PEDIDO'
    },
    integrar_filial_pedido: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'INTEGRAR_FILIAL_PEDIDO'
    },
    integrar_estoque_pedido: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'INTEGRAR_ESTOQUE_PEDIDO'
    },
    tipo_pedido_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'TIPO_PEDIDO_ID'
    },
    sincronizar_orcamento: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'SINCRONIZAR_ORCAMENTO'
    },
    sincronizar_pedido: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'SINCRONIZAR_PEDIDO'
    },
    status_pedido: {
        type:Sequelize.STRING,
        allowNull: true,
        field: 'STATUS_PEDIDO'
    },
    status_orcamento: {
        type:Sequelize.STRING,
        allowNull: true,
        field: 'STATUS_ORCAMENTO'
    },
    separar_produtos_pedido: {
        type:Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'SEPARAR_PRODUTOS_PEDIDO'
    },
    vendedor_padrao_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'VENDEDOR_PADRAO_ID'
    },
    filial_padrao_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'FILIAL_PADRAO_ID'
    },    
    forma_pagamento_id: {
        type:Sequelize.INTEGER,
        allowNull: true,
        field: 'FORMA_PAGAMENTO_ID'
    },  
})

module.exports = Integracao;