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
    },
    exige_qtd_min_max: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        defaultValue: 'N',
        field: 'exige_qtd_min_max'
    }
}, {
    tableName: 'enderecamento_area',
    timestamps: false
});

module.exports = EnderecamentoArea;
