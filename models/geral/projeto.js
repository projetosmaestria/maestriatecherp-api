const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Projeto = database.define('projeto', {
    id_projeto: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID_PROJETO',
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    lig_id_cliente: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'LIG_ID_CLIENTE'
    },
    data_inicio_estimado: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_INICIO_ESTIMADO'
    },
    data_fim_estimado: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_FIM_ESTIMADO'
    },
    rece_estimado: {
        type: Sequelize.FLOAT,
        allowNull: true,
        field: 'RECE_ESTIMADO'
    },
    fornecedor_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'FORNECEDOR_ID'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    }
})

module.exports = Projeto;