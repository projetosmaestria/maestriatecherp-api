const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const Empresa = database.define('empresas', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'FILIAL',
        get: function () {
            var codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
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
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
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
    },
    indicador_presenca: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: -1,
        field: 'INDICADOR_PRESENCA'
    },
    decimal_prod_unit: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        default: 2,
        field: 'DECIMAL_PROD_UNIT'
    },
    decimal_prod_qtde: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        default: 1,
        field: 'DECIMAL_PROD_QTDE'
    },
    decimal_prod_unit_compras: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 2,
        field: 'DECIMAL_PROD_UNIT_COMPRAS'
    },
    decimal_prod_qtde_compras: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 1,
        field: 'DECIMAL_PROD_QTDE_COMPRAS'
    },
    decimal_prod_unit_vendas: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 2,
        field: 'DECIMAL_PROD_UNIT_VENDAS'
    },
    decimal_prod_qtde_vendas: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 1,
        field: 'DECIMAL_PROD_QTDE_VENDAS'
    },
    cobranca_frete: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: null,
        field: 'COBRANCA_FRETE'
    },
})

module.exports = Empresa;
