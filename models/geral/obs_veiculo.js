const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

// Observações do veículo (histórico de anotações do SAX desktop; obs_vei tem chave estrangeira para cad_veic)
const ObsVeiculo = database.define('obs_vei', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        primaryKey: true,
        field: 'CODIGO'
    },
    veiculo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'VEICULO'
    },
    usuario: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'USUARIO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        field: 'DATA_CADASTRO'
    },
    hora_cadastro: {
        type: Sequelize.STRING(8),
        field: 'HORA_CADASTRO'
    },
    observacao: {
        type: Sequelize.STRING(255),
        allowNull: false,
        field: 'OBSERVACAO'
    },
    contador_veiculo: {
        type: Sequelize.DECIMAL(20, 3),
        field: 'CONTADOR_VEICULO'
    },
})

module.exports = ObsVeiculo;
