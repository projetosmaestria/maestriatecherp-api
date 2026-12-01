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
    },
    filial_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'filial_id'
    },
    setor_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'setor_id'
    },
    ativo: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        defaultValue: 'S',
        field: 'ativo'
    }
}, {
    tableName: 'enderecamento_area',
    timestamps: false
});

const Empresa = require('../parametro/empresa');
const Setor = require('../compra/setor');

EnderecamentoArea.belongsTo(Empresa, { foreignKey: 'filial_id', as: 'empresa', constraints: false });
EnderecamentoArea.belongsTo(Setor, { foreignKey: 'setor_id', as: 'setor', constraints: false });

module.exports = EnderecamentoArea;
