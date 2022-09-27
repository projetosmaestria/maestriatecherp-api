const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Hashids = require("hashids/cjs");

const GrupoUsuario = database.define('grupo_usuario', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            var codigo = this.getDataValue('codigo');
            var hashids = new Hashids(process.env.SECRET, 30);
            return hashids.encode(codigo);
        }
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    ativo: {
        type: Sequelize.ENUM(['1', '0']),
        allowNull: false,
        defaultValue: '1',
        field: 'ATIVO',
        get: function () {
            return (this.getDataValue('ativo') == -1) ? 'S' : 'N';
        }
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO'
    }
})

module.exports = GrupoUsuario;