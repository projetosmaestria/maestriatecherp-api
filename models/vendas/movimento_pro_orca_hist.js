const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const MovimentoProOrcaHist = database.define('movimento_pro_orca_hist', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    orcamento_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ORCAMENTO_ID'
    },
    sequencia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SEQUENCIA'
    },
    movimento_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'MOVIMENTO_ID'
    },
    usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'USUARIO_ID'
    },
    acao: {
        type: Sequelize.STRING(50),
        allowNull: false,
        field: 'ACAO'
    },
    situacao_anterior: {
        type: Sequelize.STRING(10),
        allowNull: true,
        field: 'SITUACAO_ANTERIOR'
    },
    situacao_nova: {
        type: Sequelize.STRING(10),
        allowNull: true,
        field: 'SITUACAO_NOVA'
    },
    descricao: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'DESCRICAO'
    },
    data_registro: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW,
        field: 'DATA_REGISTRO'
    }
}, {
    tableName: 'movimento_pro_orca_hist',
    timestamps: false
});

module.exports = MovimentoProOrcaHist;
