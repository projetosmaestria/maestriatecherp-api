const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Categoria = database.define('cad_categ', {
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
        field: 'DESCRICAO'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO'
    }
})

module.exports = Categoria;