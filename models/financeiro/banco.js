const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Banco = database.define('bancos', {
    // Código COMPE com dígito (ex.: 001-9), informado no cadastro: não é sequencial
    codigo: {
        type: Sequelize.STRING(5),
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
})

module.exports = Banco;