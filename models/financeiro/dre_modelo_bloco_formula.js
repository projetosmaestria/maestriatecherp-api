const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const DreModeloBlocoFormula = database.define('dre_modelo_bloco_formula', {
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
    bloco_ordem: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'BLOCO_ORDEM'
    },
    operador: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: '+',
        field: 'OPERADOR'
    }
}, {
    tableName: 'dre_modelo_bloco_formula',
    timestamps: false
});

module.exports = DreModeloBlocoFormula;
