const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Subgrupo = database.define('subgrupos', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    codigo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CODIGO'
    },
    cod_grupo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'COD_GRUPO'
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
});

module.exports = Subgrupo;