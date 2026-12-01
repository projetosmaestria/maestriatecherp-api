const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const FotoLaudo = database.define('fotos_laudo', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    laudo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'LAUDO'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO'
    },
    seq: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SEQ'
    },
    foto: {
        type: Sequelize.BLOB,
        allowNull: true,
        field: 'FOTO'
    },
})

module.exports = FotoLaudo;