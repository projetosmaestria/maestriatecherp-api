const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Empresa = require('../parametro/empresa');
const EnderecamentoArea = require('./enderecamento_area');
const EnderecamentoSetor = require('./enderecamento_setor');

// Estrutura criada e ajustada por scripts_banco/script_enderecamento.sql (o sync({ alter: true }) saiu).
// As telas e o aplicativo gravam pelos controllers de controllers/enderecamento (SQL próprio, com validação e auditoria).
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
        allowNull: true,
        field: 'id_filial'
    },
    nome: {
        type: Sequelize.STRING(100),
        allowNull: false,
        field: 'nome'
    },
    id_area: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'id_area'
    },
    id_setor: {
        type: Sequelize.INTEGER,
        allowNull: true,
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
    }
}, {
    tableName: 'enderecamento',
    timestamps: false
});

// Associações
Enderecamento.belongsTo(Empresa, { foreignKey: 'id_filial', as: 'empresa', constraints: false });
Enderecamento.belongsTo(EnderecamentoArea, { foreignKey: 'id_area', as: 'area', constraints: false });
Enderecamento.belongsTo(EnderecamentoSetor, { foreignKey: 'id_setor', as: 'setor', constraints: false });

module.exports = Enderecamento;
