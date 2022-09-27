const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const Hashids = require("hashids/cjs");

const Grupo = database.define('cad_pgru', {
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
    },
    ativo: {
        type: Sequelize.ENUM(['S','N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO'
    }
})

/*Grupo.associate = (model) => {
    Grupo.hasMany(model.Subgrupo, { foreignKey: 'COD_GRUPO' });
};*/

module.exports = Grupo;