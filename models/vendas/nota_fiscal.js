const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const NotaFiscal = database.define('cad_nf', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FILIAL',
    },
    serie: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SERIE',
    },
    numero_nf: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'NUMERO_NF',
    },
    chave_nfe: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CHAVE_NFE',
    },
    transacao: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'TRANSACAO',
    },
    ecf: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'ECF',
    },
    cli_for: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'CLI_FOR',
    },
    codigo_cli_for: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CODIGO_CLI_FOR',
    },
    para_consumo: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        field: 'PARA_CONSUMO',
    },
    endereco: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ENDERECO_CLI_FOR',
    },
    numero: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NUMERO_CLI_FOR',
    },
    complemento: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'COMPLEMENTO_CLI_FOR',
    },
    bairro: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'BAIRRO_CLI_FOR',
    },
    cidade: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CIDADE_CLI_FOR',
    },
    estado: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ESTADO_CLI_FOR',
    },
    cep: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CEP_CLI_FOR',
    },
    pedido: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PEDIDO',
    },
    forma_pagamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FORMA_PAGAMENTO',
    },
    vendedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'VEND1',
    },
    total_produtos: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'TOTAL_PRODUTOS',
    },
    valor_frete: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_FRETE',
    },
    valor_seguro: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_SEGURO',
    },
    valor_outras_despesas: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_OUTRAS_DESPESAS',
    },
    desc_produtos: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'DESC_PROD',
    },
    desc_servicos: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'DESC_SERV',
    },
    total_servicos: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'TOTAL_SERVICOS',
    },
    total_nf: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'TOTAL_NF',
    },
    frete: {
        type: Sequelize.ENUM('C','F','T','R','D','S'),
        allowNull: false,
        default: 'S',
        field: 'FRETE',
    },
    transportadora: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'TRANSPORTADORA',
    },
    data_emissao: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_EMISSAO',
    },
    data_saida_entrada: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_SAIDA_ENTRADA',
    },
    hora_saida_entrada: {
        type: Sequelize.TIME,
        allowNull: false,
        field: 'HORA_SAIDA_ENTRADA',
    },
    data_cancelamento: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CANCELAMENTO',
    },
    quant_parcelas: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'QTDE_PARCELAS',
    },
    dias_primeira: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'DIAS_PRIMEIRA',
    },
    intervalo_parcelas: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'INTERVALO_PARCELAS',
    },
    prazo_medio: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'PRAZO_MEDIO',
    },
    tabela: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'TABELA',
    },
    cancelada: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'CANCELADA',
    },
    observacoes: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'OBSERVACOES',
    },
    impresso: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'IMPRESSO',
    }
})

module.exports = NotaFiscal;