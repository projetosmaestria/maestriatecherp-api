const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const EmpresaParametros = database.define('empresa_parametros', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'id'
    },
    empresa_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        unique: true,
        field: 'empresa_id'
    },
    separacao_cegas: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'N',
        field: 'separacao_cegas'
    },
    permitir_encerrar_pendente: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'N',
        field: 'permitir_encerrar_pendente'
    },
    habilitar_separacao_caixa: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'S',
        field: 'habilitar_separacao_caixa'
    },
    nomenclatura_caixa: {
        type: Sequelize.STRING(50),
        allowNull: false,
        defaultValue: 'Caixa',
        field: 'nomenclatura_caixa'
    },
    status_iniciar_separacao: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'status_iniciar_separacao'
    },
    status_finalizar_separacao: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'status_finalizar_separacao'
    },
    // WhatsApp ao fornecedor no faturamento de entrada lançado pelo aplicativo (scripts_banco/script_faturamento_app_whatsapp.sql)
    whatsapp_faturamento_entrada: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'N',
        field: 'whatsapp_faturamento_entrada'
    },
    mensagem_whatsapp_faturamento: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'mensagem_whatsapp_faturamento'
    },
    whatsapp_webhook_chave: {
        type: Sequelize.STRING(64),
        allowNull: true,
        field: 'whatsapp_webhook_chave'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: Sequelize.NOW,
        field: 'data_cadastro'
    },
    data_alteracao: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: Sequelize.NOW,
        field: 'data_alteracao'
    }
}, {
    tableName: 'empresa_parametros',
    timestamps: false
});

module.exports = EmpresaParametros;
