const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Hashids = require("hashids/cjs");

const Permissoes = database.define('permissoes', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            var codigo = this.getDataValue('codigo');
            var hashids = new Hashids(process.env.SECRET, 30);
            return hashids.encode(codigo);
        }
    },
    operacoes: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OPCOES'
    },
    colaborador: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'VENDEDOR'
    }
})


module.exports = Permissoes;