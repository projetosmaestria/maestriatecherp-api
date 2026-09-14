const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const LancamentoContaCorrente = database.define('lancamento_conta_corrente', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    empresa_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'EMPRESA_ID'
    },
    faturamento_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'FATURAMENTO_ID'
    },
    tipo_documento: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TIPO_DOCUMENTO'
    },
    cliente_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CLIENTE_ID'
    },
    fornecedor_transportador_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'FORNECEDOR_TRANSPORTADOR_ID'
    },
    usuario_vendedor_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'USUARIO_VENDEDOR_ID'
    },
    tipo_movimento: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TIPO_MOVIMENTO'
    },
    data_lancamento: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_LANCAMENTO'
    },
    valor: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        field: 'VALOR'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO'
    },
    observacao: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'OBSERVACAO'
    },
    data_faturamento: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_FATURAMENTO'
    },
    aceite: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ACEITE'
    },
    verificacao_financeira: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'VERIFICACAO_FINANCEIRA'
    },
    usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'USUARIO_ID'
    },
    data_hora_lancamento: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'DATA_HORA_LANCAMENTO'
    }
}, {
    timestamps: false,
    freezeTableName: true
});

module.exports = LancamentoContaCorrente;
