const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

// Define a estrutura da tabela de cadastro de metas no Sequelize
const Metas = database.define('metas', {
    id_meta: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID_META',
    },
    descricao: {
        type: Sequelize.STRING(100),
        allowNull: false,
        defaultValue: '',
        field: 'DESCRICAO',
    },
    data_inicial: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_INICIAL',
    },
    data_final: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_FINAL',
    },
    lig_id_filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'LIG_ID_FILIAL',
    },
    ativo: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO',
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO',
    },
    considerar_impostos: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        defaultValue: 'S',
        field: 'CONSIDERAR_IMPOSTOS',
    },
    considerar_devolucoes: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        defaultValue: 'S',
        field: 'CONSIDERAR_DEVOLUCOES',
    },
    considerar_fretes: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        defaultValue: 'N',
        field: 'CONSIDERAR_FRETES',
    }
}, {
    tableName: 'metas',
    timestamps: false
});

module.exports = Metas;
