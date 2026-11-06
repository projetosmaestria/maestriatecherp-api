const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const DreModeloBlocoConta = database.define('dre_modelo_bloco_conta', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    bloco_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'BLOCO_ID'
    },
    // Código interno do plano financeiro (principal.plano_financeiro.CODIGO; outro banco, sem chave estrangeira)
    plano_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PLANO_ID'
    }
}, {
    tableName: 'dre_modelo_bloco_conta',
    timestamps: false
});

module.exports = DreModeloBlocoConta;
