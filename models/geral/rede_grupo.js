const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const Hashids = require("hashids/cjs");

const RedeGrupo = database.define('redes_grupos', {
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
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    }
})

module.exports = RedeGrupo;