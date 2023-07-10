const Sequelize = require('sequelize');
const database = require('../../../databases/sq_principal');

const Setor = database.define('integracao_webcontinental_setor', {
    id: {
        type:Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    integracao_webcontinental_id: {
        type:Sequelize.INTEGER,
        allowNull: false,
        field: 'INTEGRACAO_WEBCONTINENTAL_ID'
    },
    setor_estoque_id: {
        type:Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SETOR_ESTOQUE_ID'
    },
    centro_distribuicao_id: {
        type:Sequelize.INTEGER,
        allowNull: false,
        field: 'CENTRO_DISTRIBUICAO_ID'
    }
})

module.exports = Setor;