const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const PlanoFinanc = require("../financeiro/plano_financeiro");
const helper = require('../../utils/helper.util');

const PlanoContabil = database.define('plano_contabil', {
    id_plano: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID_PLANO',
        get: function () {
            var id_plano = this.getDataValue('id_plano');
            return helper.verificarCodificarPk(id_plano);
        }
    },
    codigo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CODIGO',
        get: function () {
            var codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    ana_sin: {
        type: Sequelize.ENUM(['A', 'S']),
        allowNull: false,
        defaultValue: 'A',
        field: 'ANA_SIN'
    },
    nivel: {
        type: Sequelize.CHAR,
        allowNull: false,
        defaultValue: 'O',
        field: 'NIVEL'
    },
    cod_contabil: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'COD_CONTABIL'
    },
    tipo_conta: {
        type: Sequelize.ENUM(['A', 'P', 'R', 'L', 'C']),
        allowNull: false,
        defaultValue: 'A',
        field: 'TIPO_CONTA'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVA'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    id_conta_titular: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: null,
        field: 'ID_CONTA_TITULAR',
        get: function () {
            var id_conta_titular = this.getDataValue('id_conta_titular');
            return helper.verificarCodificarPk(id_conta_titular);
        }
    }
});

PlanoContabil.hasMany(PlanoFinanc, { foreignKey: "id_codigo_contabil" });

PlanoFinanc.belongsTo(PlanoContabil, {
    foreignKey: "id_codigo_contabil",
    targetKey: 'codigo'
});

module.exports = PlanoContabil;