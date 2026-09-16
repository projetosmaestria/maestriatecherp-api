const Sequelize = require('sequelize');
const database = require('../../databases/sq_producao');

const AponPerda = database.define('apon_perda', {
    item: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        allowNull: false,
        defaultValue: 0,
        field: 'ITEM'
    },
    producao: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        allowNull: false,
        defaultValue: 0,
        field: 'PRODUCAO'
    },
    produto_original: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'PRODUTO_ORIGINAL'
    },
    produto_perda: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'PRODUTO_PERDA'
    },
    qtde: {
        type: Sequelize.DOUBLE,
        defaultValue: 0,
        field: 'QTDE'
    },
    lote: {
        type: Sequelize.STRING(255),
        allowNull: true,
        field: 'LOTE'
    },
    motivo: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'MOTIVO'
    }
}, {
    tableName: 'apon_perda',
    timestamps: false,
    freezeTableName: true
});

module.exports = AponPerda;
