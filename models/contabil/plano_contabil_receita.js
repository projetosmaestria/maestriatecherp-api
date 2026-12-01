const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const PlanoFinanc = require("../financeiro/plano_financeiro");
const helper = require('../../utils/helper.util');

const PlanoContabilRec = database.define('plano_contabil_receita', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            var id = this.getDataValue('id');
            return helper.verificarCodificarPk(id);
        }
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
        type: Sequelize.DATEONLY,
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