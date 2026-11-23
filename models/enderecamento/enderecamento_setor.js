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
    },
    area_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'area_id'
    },
    filial_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'filial_id'
    },
    ativo: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        defaultValue: 'S',
        field: 'ativo'
    }
}, {
    tableName: 'enderecamento_setor',
    timestamps: false
});

const EnderecamentoArea = require('./enderecamento_area');
EnderecamentoSetor.belongsTo(EnderecamentoArea, { foreignKey: 'area_id', as: 'area', constraints: false });

const Empresa = require('../parametro/empresa');
EnderecamentoSetor.belongsTo(Empresa, { foreignKey: 'filial_id', as: 'empresa', constraints: false });

module.exports = EnderecamentoSetor;
