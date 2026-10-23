const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const ObsOrc = database.define('obs_orc', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    orcamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'ORCAMENTO'
    },
    usuario: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'USUARIO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    hora_cadastro: {
        type: Sequelize.TIME,
        allowNull: false,
        field: 'HORA_CADASTRO'
    },
    observacao: {
        type: Sequelize.STRING(600),
        allowNull: false,
        defaultValue: '',
        field: 'OBSERVACAO'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SINCRONIZADO'
    },
    tipo: {
        type: Sequelize.ENUM('VENDAS', 'COMPRAS'),
        allowNull: false,
        defaultValue: 'VENDAS',
        field: 'TIPO'
    }
}, {
    tableName: 'obs_orc',
    timestamps: false
});

module.exports = ObsOrc;
