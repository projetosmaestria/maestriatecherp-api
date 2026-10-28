const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const PlanoFinanc = database.define('plano_financeiro', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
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
    plano_contas: {
        type: Sequelize.ENUM(['P', 'A']),
        allowNull: false,
        defaultValue: 'P',
        field: 'PLANO_CONTAS'
    },
    tipo: {
        type: Sequelize.CHAR,
        allowNull: false,
        defaultValue: 'O',
        field: 'TIPO'
    },
    superior: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: '0',
        field: 'SUPERIOR'
    },
    cod_contabil: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'COD_CONTABIL'
    },
    tipo_conta: {
        type: Sequelize.ENUM(['A', 'P', 'R']),
        allowNull: false,
        defaultValue: 'A',
        field: 'TIPO_CONTA'
    },
    receita_despesa: {
        type: Sequelize.CHAR,
        allowNull: false,
        defaultValue: '',
        field: 'RECEITA_DESPESA'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    id_codigo_contabil: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: null,
        field: 'ID_CODIGO_CONTABIL'
    },
    receita_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: null,
        field: 'RECEITA_ID'
    },
    total_result: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        field:  'TOTAL_RESULT'
    },
    cod_relacional: {
        type: Sequelize.STRING(20),
        allowNull: true,
        defaultValue: '0',
        field: 'COD_RELACIONAL'
    }
});

module.exports = PlanoFinanc;