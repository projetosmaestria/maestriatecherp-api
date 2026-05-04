const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const EnderecamentoSetor = database.define('enderecamento_setor', {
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
    tableName: 'enderecamento_setor',
    timestamps: false
});

module.exports = EnderecamentoSetor;
