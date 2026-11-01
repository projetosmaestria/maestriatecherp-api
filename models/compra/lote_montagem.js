const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const Lote_montagem = database.define('cad_lote', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    data_abertura: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_ABERTURA'
    },
    hora_abertura: {
        type: Sequelize.TIME,
        allowNull: false,
        field: 'HORA_ABERTURA'
    },
    data_fechamento: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_FECHAMENTO'
    },
    hora_fechamento: {
        type: Sequelize.TIME,
        allowNull: true,
        field: 'HORA_FECHAMENTO'
    },
    fatur_entrada: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'FATUR_ENTRADA'
    },
    fatur_saida: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'FATUR_SAIDA'
    },
    usuario: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'USUARIO'
    },
    situacao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'SITUACAO'
    },
    origem: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ORIGEM'
    },
})

module.exports = Lote_montagem;