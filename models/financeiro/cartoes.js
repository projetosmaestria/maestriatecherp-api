const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const Cartoes = database.define('ct_cartao', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    conta: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CONTA'
    },
    cartao: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CARTAO'
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    tipo_car: {
        type: Sequelize.ENUM('C', 'D'),
        allowNull: false,
        field: 'TIPO_CAR'
    },
    tipo_fin: {
        type: Sequelize.ENUM('A', 'L'),
        allowNull: false,
        field: 'TIPO_FIN'
    },
    ativo: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        field: 'ATIVO'
    },
    juros: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'JUROS'
    },
})

module.exports = Cartoes;