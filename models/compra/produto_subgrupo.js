const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ProdutoSubgrupo = database.define('subgrupos', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    cod_grupo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'COD_GRUPO'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'DESCRICAO',
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    ativo: {
        type: Sequelize.ENUM(['S','N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    }
})

module.exports = ProdutoSubgrupo;
