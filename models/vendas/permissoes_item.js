const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Hashids = require("hashids/cjs");

const PermissoesItem = database.define('permissoes_item', {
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
    modulo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    opcao: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    tipo: {
        type: Sequelize.ENUM('menu','funcao','acao','outro'),
        default: 'outro',
        allowNull: false,
    },
    controlador_frontend: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    icone: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    created_at: {
        type: Sequelize.DATE,
        allowNull: true,
    },
    updated_at: {
        type: Sequelize.DATE,
        allowNull: true,
    },
})

module.exports = PermissoesItem;