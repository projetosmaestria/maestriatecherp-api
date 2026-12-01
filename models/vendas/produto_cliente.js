const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ProdutoCliente = database.define('prod_clie', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    codigo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CODIGO',
    },
    cliente: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CLIENTE',
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PRODUTO',
    },
    maquina_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'MAQUINA_ID',
    },
    marca_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'MARCA_ID',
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
        allowNull: false,
        field: 'SERIE',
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
        field: 'OBSERVACAO_OFICINA',
    },
    defeito: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DEFEITO',
    },
})

module.exports = ProdutoCliente;