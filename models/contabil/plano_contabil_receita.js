const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Hashids = require("hashids/cjs");
const PlanoFinanc = require("../financeiro/plano_financeiro");

const PlanoContabilRec = database.define('plano_contabil_receita', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    codigo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CODIGO'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    tipo: {
        type: Sequelize.ENUM(['A', 'S']),
        allowNull: false,
        defaultValue: 'A',
        field: 'TIPO'
    },
    conta_superior: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CONTA_SUPERIOR'
    },
    nivel: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'NIVEL'
    },
    natureza: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'NATUREZA'
    },
    orientacoes: {
        type: Sequelize.TEXT,
        allowNull: true,
        defaultValue: null,
        field: 'ORIENTACOES'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO'
    }
});

PlanoContabilRec.hasMany(PlanoFinanc, { foreignKey: "receita_id" });

PlanoFinanc.belongsTo(PlanoContabilRec, {
    foreignKey: "receita_id",
    as: "plano_contabil_receita",
});

module.exports = PlanoContabilRec;