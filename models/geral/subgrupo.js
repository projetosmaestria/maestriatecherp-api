const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const Hashids = require("hashids/cjs");
const Grupo = require("./subgrupo");

const Subgrupo = database.define('subgrupos', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            var codigo = this.getDataValue('id');
            var hashids = new Hashids(process.env.SECRET, 30);
            return hashids.encode(codigo);
        }
    },
    codigo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CODIGO'
    },
    cod_grupo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'COD_GRUPO',
        get: function () {
            var cod_grupo = this.getDataValue('cod_grupo');
            var hashids = new Hashids(process.env.SECRET, 30);
            return hashids.encode(cod_grupo);
        }
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO'
    }
});

module.exports = Subgrupo;