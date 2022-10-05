const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Hashids = require("hashids/cjs");
const PermissoesItens = require("./permissoes_item");

const PermissoesModulo = database.define('permissoes_modulo', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        get: function () {
            var id = this.getDataValue('id');
            var hashids = new Hashids(process.env.SECRET, 30);
            return hashids.encode(id);
        }
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    controlador_frontend: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    icone: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    icone_hover: {
        type: Sequelize.STRING,
        allowNull: false,
    },
})


PermissoesModulo.hasMany(PermissoesItens, {foreignKey: "modulo_id"});

PermissoesItens.belongsTo(PermissoesModulo, {
    foreignKey: "modulo_id",
    as: "modulo",
});

module.exports = PermissoesModulo;