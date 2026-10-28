const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const DreModelo = database.define('dre_modelo', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    nome: {
        type: Sequelize.STRING(150),
        allowNull: false,
        field: 'NOME'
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
    tableName: 'dre_modelo',
    timestamps: false
});

const DreModeloBloco = require('./dre_modelo_bloco');
DreModelo.hasMany(DreModeloBloco, { foreignKey: 'DRE_MODELO_ID', as: 'blocos' });

module.exports = DreModelo;

