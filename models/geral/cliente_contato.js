const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ClienteContato = database.define('cli_cont', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    cliente_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CLIENTE'
    },
    sequencia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SEQUENCIA'
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'NOME'
    },
    data_nasc: {
        type: Sequelize.STRING(10), // 1899-12-30 = sem data, como o desktop grava
        allowNull: false,
        defaultValue: '1899-12-30',
        field: 'DATA_NASC'
    },
    telefone: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '',
        field: 'TELEFONE'
    },
    ramal: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '',
        field: 'RAMAL'
    },
    fax: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '',
        field: 'FAX'
    },
    celular: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '',
        field: 'CELULAR'
    },
    email: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '',
        field: 'EMAIL'
    },
    observacoes: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '',
        field: 'OBSERVACOES'
    },
    setor: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'SETOR'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SINCRONIZADO'
    },
    comprador: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        defaultValue: 'N',
        field: 'COMPRADOR'
    },
    receber_catalogo: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: true,
        defaultValue: 'N',
        field: 'RECEBER_CATALOGO'
    },
    endereco: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'ENDERECO'
    },
    numero: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'NUMERO'
    },
    complemento: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '',
        field: 'COMPLEMENTO'
    },
    bairro: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'BAIRRO'
    },
    cep: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '00000-000',
        field: 'CEP'
    },
    cidade: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'CIDADE'
    },
    estado: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'ESTADO'
    },
    pais: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '1058',
        field: 'PAIS'
    },
    email_endereco: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '',
        field: 'EMAIL_ENDERECO'
    },
    codigo_cidade_ibge: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'CODIGO_CIDADE_IBGE'
    },
    cno: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: null,
        field: 'CNO'
    },
    cno_destacar_nfe: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: true,
        defaultValue: 'N',
        field: 'CNO_DESTACAR_NFE'
    },
    cni: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: null,
        field: 'CNI'
    },
    cni_destacar_nfe: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: true,
        defaultValue: 'N',
        field: 'CNI_DESTACAR_NFE'
    },
    ativo: {
        type: Sequelize.STRING(1),
        allowNull: true,
        field: 'ATIVO'
    },
    identificador: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '',
        field: 'IDENTIFICADOR'
    },
    ativo: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    }
});

module.exports = ClienteContato;