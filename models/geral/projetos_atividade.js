const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const ProjetosAtividade = database.define('projeto_atividades', {
    id_atividade: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID_ATIVIDADE',
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    lig_id_projeto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'LIG_ID_PROJETO'
    },
    esforco_estimado: {
        type: Sequelize.TIME,
        allowNull: true,
        field: 'ESFORCO_ESTIMADO'
    },
    esforco_real: {
        type: Sequelize.TIME,
        allowNull: true,
        field: 'ESFORCO_REAL'
    },
    recebimento_estimado: {
        type: Sequelize.FLOAT,
        allowNull: false,
        defaultValue: 0,
        field: 'RECEBIMENTO_ESTIMADO'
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
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    }
})

module.exports = ProjetosAtividade;