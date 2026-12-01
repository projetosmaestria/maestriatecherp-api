const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const Motorista = database.define('cad_motorista', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            var id = this.getDataValue('id');
            return helper.verificarCodificarPk(id);
        }
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    cnh: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CNH'
    },
    cpf: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CPF'
    },
    validade: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'VALIDADE'
    },
    categoria: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'CATEGORIA'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_CADASTRO'
    },
})

module.exports = Motorista;