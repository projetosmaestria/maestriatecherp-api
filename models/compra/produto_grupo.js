const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ProdutoGrupo = database.define('cad_pgru', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'NOME',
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

module.exports = ProdutoGrupo;
