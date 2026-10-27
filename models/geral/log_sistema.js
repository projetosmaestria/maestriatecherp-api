const Sequelize = require('sequelize');
const database = require('../../databases/sq_xlog');

// Tabela `log` do SAX desktop (xlog): recebe um resumo de cada alteração feita pelo SAX Web
const LogSistema = database.define('log', {
    codigo: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true, field: 'CODIGO' },
    apelido: { type: Sequelize.STRING(20), allowNull: false, defaultValue: '', field: 'APELIDO' },
    computador: { type: Sequelize.STRING(30), allowNull: false, defaultValue: '', field: 'COMPUTADOR' },
    data: { type: Sequelize.DATEONLY, allowNull: false, field: 'DATA' },
    hora: { type: Sequelize.STRING(8), allowNull: false, field: 'HORA' },
    acao: { type: Sequelize.STRING(1), allowNull: false, defaultValue: '', field: 'ACAO' },
    historico: { type: Sequelize.TEXT('medium'), allowNull: true, field: 'HISTORICO' },
})

module.exports = LogSistema;
