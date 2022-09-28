const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Hashids = require("hashids/cjs");

const Empresa = database.define('empresas', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'FILIAL',
        get: function () {
            var codigo = this.getDataValue('codigo');
            var hashids = new Hashids(process.env.SECRET, 30);
            return hashids.encode(codigo);
        }
    },
    razao_social: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'RAZAO_SOCIAL'
    },
    nome_fantasia: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME_FANTASIA'
    },
    cnpj: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CNPJ'
    },
    inscricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'INSCRICAO'
    },
    situacao: {
        type: Sequelize.ENUM(['A', 'I']),
        allowNull: false,
        defaultValue: 'A',
        field: 'SITUACAO'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO'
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
    pais: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'PAIS'
    },
    telefone: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TELEFONE'
    },
    email: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'EMAIL'
    }
})

module.exports = Empresa;
