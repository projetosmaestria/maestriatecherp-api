const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const MovimentoProOrca = database.define('movimento_pro_orca', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    pro_orca_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'PRO_ORCA_ID'
    },
    orcamento_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'ORCAMENTO_ID'
    },
    separacao_usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'SEPARACAO_USUARIO_ID'
    },
    faturamento_usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'FATURAMENTO_USUARIO_ID'
    },
    sequencia: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'SEQUENCIA'
    },
    sequencia_pro_orca: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'SEQUENCIA_PRO_ORCA'
    },
    qtde_separada: {
        type: Sequelize.DECIMAL(16, 7),
        allowNull: true,
        defaultValue: 0,
        field: 'QTDE_SEPARADA'
    },
    qtde_separada_efetiva: {
        type: Sequelize.DECIMAL(16, 7),
        allowNull: true,
        defaultValue: 0,
        field: 'QTDE_SEPARADA_EFETIVA'
    },
    nota_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'NOTA_ID'
    },
    contato_id: {
        type: Sequelize.STRING(20),
        allowNull: true,
        defaultValue: '',
        field: 'CONTATO_ID'
    },
    caixa_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: null,
        field: 'CAIXA_ID'
    },
    data_inicio_separacao: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'DATA_INICIO_SEPARACAO'
    },
    data_fim_separacao: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'DATA_FIM_SEPARACAO'
    },
    origem: {
        type: Sequelize.STRING(20),
        allowNull: true,
        defaultValue: 'SAXWEB',
        field: 'ORIGEM'
    },
    data_registro: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'DATA_REGISTRO'
    },
    situacao: {
        type: Sequelize.ENUM('A', 'AL', 'L'),
        allowNull: false,
        defaultValue: 'A',
        field: 'SITUACAO'
    }
}, {
    tableName: 'movimento_pro_orca',
    timestamps: false
});

module.exports = MovimentoProOrca;
