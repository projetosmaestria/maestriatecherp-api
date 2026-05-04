const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const EnderecamentoArea = database.define('enderecamento_area', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'codigo'
    },
    descricao: {
        type: Sequelize.STRING(100),
        allowNull: false,
        field: 'descricao'
    }
}, {
    tableName: 'enderecamento_area',
    timestamps: false
});

module.exports = EnderecamentoArea;
