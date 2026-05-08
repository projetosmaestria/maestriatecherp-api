const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Empresa = require('../parametro/empresa');
const EnderecamentoArea = require('./enderecamento_area');
const EnderecamentoSetor = require('./enderecamento_setor');

const Enderecamento = database.define('enderecamento', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'codigo'
    },
    id_filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'id_filial'
    },
    nome: {
        type: Sequelize.STRING(100),
        allowNull: false,
        field: 'nome'
    },
    id_area: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'id_area'
    },
    id_setor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'id_setor'
    },
    seta: {
        type: Sequelize.ENUM('C', 'B', 'D', 'E', 'CD', 'CE', 'BD', 'BE'),
        allowNull: true,
        defaultValue: null,
        field: 'seta'
    },
    ativo: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
        field: 'ativo'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: Sequelize.NOW,
        field: 'data_cadastro'
    },
    qtd_minima: {
        type: Sequelize.DECIMAL(15, 4),
        allowNull: false,
        defaultValue: 0,
        field: 'qtd_minima'
    },
    qtd_maxima: {
        type: Sequelize.DECIMAL(15, 4),
        allowNull: false,
        defaultValue: 0,
        field: 'qtd_maxima'
    }
}, {
    tableName: 'enderecamento',
    timestamps: false
});

// Associações
Enderecamento.belongsTo(Empresa, { foreignKey: 'id_filial', as: 'empresa' });
Enderecamento.belongsTo(EnderecamentoArea, { foreignKey: 'id_area', as: 'area' });
Enderecamento.belongsTo(EnderecamentoSetor, { foreignKey: 'id_setor', as: 'setor' });

module.exports = Enderecamento;
