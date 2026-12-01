const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const ParametroCampos = database.define('parametro_web_campos', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'id'
    },
    id_empresa: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: '',
        field: 'id_empresa'
    },
    modulo: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'modulo'
    },
    campo: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'campo'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'descricao'
    },
    ativo: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'S',
        field: 'ativo'
    },
})

module.exports = ParametroCampos;