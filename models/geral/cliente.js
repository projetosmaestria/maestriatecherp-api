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
        type: Sequelize.ENUM('S','F','C','T'),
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
    },
})

Cliente.hasMany(TabelaPrecoCliente, { foreignKey: "cliente" });
TabelaPrecoCliente.belongsTo(Cliente, { foreignKey: "cliente" });

module.exports = Cliente;