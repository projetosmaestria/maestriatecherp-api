const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const PagIniUsuario = database.define('pag_ini_usuario', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'DESCRICAO'
    },
    url: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'URL'
    },
    permissao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'PERMISSAO'
    }
}, {
    timestamps: false,
    freezeTableName: true
});

module.exports = PagIniUsuario;
