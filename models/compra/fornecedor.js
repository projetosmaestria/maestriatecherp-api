const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Fornecedor = database.define('cad_forn', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    razao_social: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'RAZAO_SOCIAL',
    },
    nome_fantasia: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME_FANTASIA',
    },
    fis_jur: {
        type: Sequelize.ENUM('F','J'),
        allowNull: false,
        field: 'FIS_JUR',
        default: 'J'
    },
    cnpj: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CNPJ',
    },
    regime_tribut: {
        type: Sequelize.ENUM('S', 'SE', 'N'),
        allowNull: false,
        field: 'REGIME_TRIBUT',
        default: 'N'
    },
    ativ_empr: {
        type: Sequelize.ENUM('D','I','O','M','E','F','P','R','U'),
        allowNull: false,
        field: 'ATIV_EMPR',
        default: 'U'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO',
    },
    ativo: {
        type: Sequelize.ENUM('N','S'),
        allowNull: false,
        field: 'ATIVO',
        default: 'S'
    },
    contrib: {
        type: Sequelize.ENUM('N','S'),
        allowNull: false,
        field: 'CONTRIB',
        default: 'S'
    },
    inscricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'INSCRICAO',
        default: ''
    },
    suframa: {
        type: Sequelize.CHAR(9),
        allowNull: false,
        field: 'SUFRAMA',
        default: ''
    },
    telefone: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TELEFONE',
        default: ''
    },
    fax: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'FAX',
        default: ''
    },
    toll_free: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TOLL_FREE',
        default: ''
    },
    email: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'EMAIL',
    },
    celular: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CELULAR',
        default: ''
    },
    para_consumo: {
        type: Sequelize.ENUM('N','S'),
        allowNull: false,
        field: 'PARA_CONSUMO',
        default: 'N'
    },
    

    // ENDEREÇO
    endereco: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ENDERECO',
    },
    numero: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NUMERO',
    },
    complemento: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'COMPLEMENTO',
    },
    bairro: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'BAIRRO',
    },
    cidade: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CIDADE',
    },
    estado: {
        type: Sequelize.CHAR(2),
        allowNull: false,
        field: 'ESTADO',
    },
    pais: {
        type: Sequelize.CHAR(4),
        allowNull: false,
        field: 'PAIS',
        default: '1058'
    },
    cep: {
        type: Sequelize.CHAR(9),
        allowNull: false,
        field: 'CEP',
        default: '00000-000'
    },
    cod_cidade_ibge: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'COD_CIDADE_IBGE',
    },
    
    // OUTROS DADOS
    observacoes: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBSERVACOES',
        default: ''
    },
    observacoes2: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBSERVACOES2',
        default: ''
    },
    transportadora_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'TRANSPORTADORA',
        default: 0
    },
    projeto_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PROJETO_ID',
        default: 0
    },
    cnae: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ATIVIDADE',
        default: 0
    },
    atividade_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ATIVIDADE_ID',
        default: 0
    },
    centro_custo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CENTRO_CUSTO',
        default: 0
    },
    depart_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'DEPART',
        default: 0
    },
    rede_grupo_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'REDE_GRUPO',
    },
    qtde_copia_imprimir_faturamento: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'QTDE_COPIA_IMPRIMIR_FATURAMENTO',
    },
    prazo_previsao_entrega_dias: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PRAZO_PREVISAO_ENTREGA_DIAS',
    },
    cliente_copia_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CLIENTE_COPIA_ID',
    },
    
    // COMPRA AUTOMÁTICA
    email_compra_automatica: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'EMAIL_COMPRA_AUTOMATICA',
    },
    prev_entrega_compra_automatica: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PREV_ENTREGA_COMPRA_AUTOMATICA',
    },
    forma_pgto_compra_automatica_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'FORMA_PGTO_COMPRA_AUTOMATICA_ID',
    },
    tipo_pgto_compra_automatica_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TIPO_PGTO_COMPRA_AUTOMATICA_ID',
    },

    // Banco
    banco: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '000-0',
        field: 'BANCO',
    },
    agencia: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'AGENCIA',
    },
    conta: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'CONTA',
    },
    titular: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'NOME_TITULAR_CONTA',
    },
    chave_pix: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'CHAVE_PIX',
    },
    
    // CT-e
    taf: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TAF',
    },
    regestadual: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'REGESTADUAL',
    },
    

    // Integração - Banco do Brasil
    percentual_split: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PERCENTUAL_SPLIT',
    },
    tipo_pagamento_split_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TIPO_PAGAMENTO_SPLIT_ID',
    },
    plano_financeiro_split_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PLANO_FINANCEIRO_SPLIT_ID',
    },
    centro_custo_split_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CENTRO_CUSTO_SPLIT_ID',
    },
    projetoatividade_ct_receb_split: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'PROJETOATIVIDADE_CT_RECEB_SPLIT',
    },
    projeto_split_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PROJETO_SPLIT_ID',
    },
    atividade_split_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ATIVIDADE_SPLIT_ID',
    },
    
})

module.exports = Fornecedor;


