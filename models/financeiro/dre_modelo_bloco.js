const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const DreModeloBloco = database.define('dre_modelo_bloco', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    dre_modelo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'DRE_MODELO_ID'
    },
    ordem: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 1,
        field: 'ORDEM'
    },
    nome: {
        type: Sequelize.STRING(150),
        allowNull: false,
        field: 'NOME'
    },
    tipo: {
        type: Sequelize.STRING(20),
        allowNull: false,
        field: 'TIPO'
    },
    sinal: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: '+',
        field: 'SINAL'
    },
    destaque: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'N',
        field: 'DESTAQUE'
    },
    variavel_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'VARIAVEL_ID'
    },
    contas: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'CONTAS'
    },
    formula: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'FORMULA'
    }
}, {
    tableName: 'dre_modelo_bloco',
    timestamps: false
});

const DreModeloBlocoConta = require('./dre_modelo_bloco_conta');
const DreModeloBlocoFormula = require('./dre_modelo_bloco_formula');
const DreVariavel = require('./dre_variavel');

DreModeloBloco.hasMany(DreModeloBlocoConta, { foreignKey: 'BLOCO_ID', as: 'contas_rel' });
DreModeloBloco.hasMany(DreModeloBlocoFormula, { foreignKey: 'BLOCO_ID', as: 'formula_rel' });
DreModeloBloco.belongsTo(DreVariavel, { foreignKey: 'VARIAVEL_ID', as: 'variavel' });

module.exports = DreModeloBloco;

