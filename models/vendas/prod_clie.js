const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ProdClie = database.define('prod_clie', {
    cliente: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CLIENTE',
    },
    codigo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CODIGO',
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        primaryKey: true,
        field: 'PRODUTO',
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO',
    },
    patrimonio: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'PATRIMONIO',
    },
    serie: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'SERIE',
    },
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        primaryKey: true,
        allowNull: false,
        field: 'ID',
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SINCRONIZADO',
    },
    modelo: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'MODELO',
    },
    voltagem: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'VOLTAGEM',
    },
    cor: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'COR',
    },
    acessorio: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'ACESSORIO',
    },
    observacao_cliente: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'OBSERVACAO_CLIENTE',
    },
    observacao_oficina: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'observacao_oficina',
    },
    defeito: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DEFEITO',
    },
    marca: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'MARCA_ID',
    }
})

module.exports = ProdClie;