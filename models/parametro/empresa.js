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
    }
})

module.exports = Empresa;