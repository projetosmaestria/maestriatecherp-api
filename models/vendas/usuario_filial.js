const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const UsuarioFilial = database.define('usuario_filial', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID_USUARIO_FILIAL'
    },
    id_usuario: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'LIG_ID_USUARIO'
    },
    id_filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'LIG_ID_FILIAL'
    },
    prioridade: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PRIORIDADE'
    }
})

module.exports = UsuarioFilial;