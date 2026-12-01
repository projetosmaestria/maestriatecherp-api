const Sequelize = require('sequelize');
const database = require('../../databases/sq_xlog');

// Log de alterações dos cadastros feitas pelo SAX Web (scripts_banco/script_log_alteracao.sql)
const LogAlteracao = database.define('log_alteracao', {
    id: { type: Sequelize.BIGINT, autoIncrement: true, primaryKey: true, field: 'ID' },
    // Texto 'AAAA-MM-DD HH:MM:SS' no horário local do servidor (como o desktop), sem conversão para UTC
    data_hora: { type: Sequelize.STRING(19), allowNull: false, field: 'DATA_HORA' },
    usuario_id: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0, field: 'USUARIO_ID' },
    apelido: { type: Sequelize.STRING(20), allowNull: false, defaultValue: '', field: 'APELIDO' },
    origem: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'SAXWEB', field: 'ORIGEM' },
    ip: { type: Sequelize.STRING(45), allowNull: true, field: 'IP' },
    tabela: { type: Sequelize.STRING(64), allowNull: false, field: 'TABELA' },
    registro_id: { type: Sequelize.STRING(50), allowNull: false, field: 'REGISTRO_ID' },
    acao: { type: Sequelize.ENUM('I', 'A', 'E'), allowNull: false, field: 'ACAO' },
    resumo: { type: Sequelize.STRING(255), allowNull: false, defaultValue: '', field: 'RESUMO' },
    alteracoes: { type: Sequelize.TEXT('medium'), allowNull: true, field: 'ALTERACOES' },
})

module.exports = LogAlteracao;
