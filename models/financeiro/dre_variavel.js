const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const DreVariavel = database.define('dre_variavel', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    nome: {
        type: Sequelize.STRING(100),
        allowNull: false,
        field: 'NOME'
    },
    identificador: {
        type: Sequelize.STRING(50),
        allowNull: false,
        field: 'IDENTIFICADOR'
    },
    origem: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'D',
        field: 'ORIGEM'
    },
    descricao: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'DESCRICAO'
    },
    ativo: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW,
        field: 'DATA_CADASTRO'
    }
}, {
    tableName: 'dre_variavel',
    timestamps: false
});

module.exports = DreVariavel;
