const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const TabelaPrecoCliente = require('../compra/tabela_precos_clientes')

const Cliente = database.define('cad_clie', {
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
    tipo: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'FIS_JUR'
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    apelido: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'APELIDO'
    },
    doc: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CPF'
    },
    rg: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'RG'
    },
    email: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'EMAIL'
    },
    vendedor_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'VENDEDOR'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    endereco: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ENDERECO'
    },
    numero: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NUMERO'
    },
    complemento: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'COMPLEMENTO'
    },
    bairro: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'BAIRRO'
    },
    cep: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CEP'
    },
    cidade: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CIDADE'
    },
    estado: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ESTADO'
    },
    codigo_ibge: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'COD_CIDADE_IBGE'
    },
    pais: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'PAIS'
    },
    telefone: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TELEFONE_COM'
    },
    observacoes: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBSERVACOES'
    },
    obs_bancaria: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBS_BANCARIA'
    },
    obs_comercial1: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBS_COMERCIAL1'
    },
    obs_comercial2: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBS_COMERCIAL2'
    },
    obs_comercial3: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBS_COMERCIAL3'
    },
    obs_pessoal: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBS_PESSOAL'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    indicador_presenca: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: -1,
        field: 'INDICADOR_PRESENCA'
    },
    rede_grupo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'REDE_GRUPO'
    },
    transportadora_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'TRANSPORTADORA'
    },
    frete: {
        type: Sequelize.STRING(1),
        allowNull: true,
        default: 'S',
        field: 'FRETE'
    },
    forma_pagamento_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'FORMA_PAGAMENTO_PADRAO_ID'
    },
    tipo_recebimento_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'TIPO_RECEBIMENTO_PADRAO_ID'
    },
    id_empresa_dest: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'ID_EMPRESA_DEST'
    },
    telefone_res: {
        type: Sequelize.STRING(15),
        allowNull: true,
        field: 'TELEFONE_RES'
    },
    celular: {
        type: Sequelize.STRING(15),
        allowNull: true,
        field: 'CELULAR'
    },
    email_fiscal: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'EMAIL_FISCAL'
    },
    site: {
        type: Sequelize.STRING(50),
        allowNull: true,
        field: 'SITE'
    },    // Campos do cadastro completo (fiscal, entrega, cobrança e crédito): opcionais, sem valor o banco usa o padrão do desktop
    consumidor_final: {
        type: Sequelize.STRING(1),
        allowNull: true,
        field: 'CONSUMIDOR_FINAL'
    },
    contrib: {
        type: Sequelize.STRING(1),
        allowNull: true,
        field: 'CONTRIB'
    },
    ativ_empr: {
        type: Sequelize.STRING(1),
        allowNull: true,
        field: 'ATIV_EMPR'
    },
    atac_varejo: {
        type: Sequelize.STRING(1),
        allowNull: true,
        field: 'ATAC_VAREJO'
    },
    regime_tribut: {
        type: Sequelize.STRING(2),
        allowNull: true,
        field: 'REGIME_TRIBUT'
    },
    // Cliente criado a partir de um fornecedor ("Novo cliente a partir do fornecedor", 002.19)
    fornecedor_copia_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'FORNECEDOR_COPIA_ID'
    },
    data_nasc: {
        // Texto: o desktop grava 1899-12-30 para "sem data"
        type: Sequelize.STRING(10),
        allowNull: true,
        field: 'DATA_NASC'
    },
    cmc: {
        type: Sequelize.STRING(15),
        allowNull: true,
        field: 'CMC'
    },
    suframa: {
        type: Sequelize.STRING(9),
        allowNull: true,
        field: 'SUFRAMA'
    },
    estrangeiro: {
        type: Sequelize.STRING(1),
        allowNull: true,
        field: 'ESTRANGEIRO'
    },
    endereco_e: {
        type: Sequelize.STRING(100),
        allowNull: true,
        field: 'ENDERECO_E'
    },
    numero_e: {
        type: Sequelize.STRING(10),
        allowNull: true,
        field: 'NUMERO_E'
    },
    complemento_e: {
        type: Sequelize.STRING(255),
        allowNull: true,
        field: 'COMPLEMENTO_E'
    },
    bairro_e: {
        type: Sequelize.STRING(100),
        allowNull: true,
        field: 'BAIRRO_E'
    },
    cidade_e: {
        type: Sequelize.STRING(50),
        allowNull: true,
        field: 'CIDADE_E'
    },
    estado_e: {
        type: Sequelize.STRING(2),
        allowNull: true,
        field: 'ESTADO_E'
    },
    pais_e: {
        type: Sequelize.STRING(4),
        allowNull: true,
        field: 'PAIS_E'
    },
    cep_e: {
        type: Sequelize.STRING(9),
        allowNull: true,
        field: 'CEP_E'
    },
    email_e: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'EMAIL_E'
    },
    codigo_ibge_e: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'COD_CIDADE_IBGE_ENT'
    },
    janela_inicio: {
        type: Sequelize.STRING(8),
        allowNull: true,
        field: 'HORA_INICIO_JANELA_ENTREGA'
    },
    janela_fim: {
        type: Sequelize.STRING(8),
        allowNull: true,
        field: 'HORA_TERMINO_JANELA_ENTREGA'
    },
    endereco_c: {
        type: Sequelize.STRING(100),
        allowNull: true,
        field: 'ENDERECO_C'
    },
    numero_c: {
        type: Sequelize.STRING(10),
        allowNull: true,
        field: 'NUMERO_C'
    },
    complemento_c: {
        type: Sequelize.STRING(255),
        allowNull: true,
        field: 'COMPLEMENTO_C'
    },
    bairro_c: {
        type: Sequelize.STRING(100),
        allowNull: true,
        field: 'BAIRRO_C'
    },
    cidade_c: {
        type: Sequelize.STRING(50),
        allowNull: true,
        field: 'CIDADE_C'
    },
    estado_c: {
        type: Sequelize.STRING(2),
        allowNull: true,
        field: 'ESTADO_C'
    },
    pais_c: {
        type: Sequelize.STRING(4),
        allowNull: true,
        field: 'PAIS_C'
    },
    cep_c: {
        type: Sequelize.STRING(9),
        allowNull: true,
        field: 'CEP_C'
    },
    email_c: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'EMAIL_C'
    },
    codigo_ibge_c: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'COD_CIDADE_IBGE_COB'
    },
    limite_credito: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
        field: 'LIMITE_CREDITO'
    },
    dias_bloqueio: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'DIAS_BLOQUEIO'
    },
    bloqueado: {
        type: Sequelize.STRING(1),
        allowNull: true,
        field: 'BLOQUEADO'
    },
    bloq_motivo: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'BLOQ_MOTIVO'
    },
    dia_venc_padrao: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'DIA_VENC_PADRAO'
    },
})

Cliente.hasMany(TabelaPrecoCliente, { foreignKey: "cliente" });
TabelaPrecoCliente.belongsTo(Cliente, { foreignKey: "cliente" });

module.exports = Cliente;