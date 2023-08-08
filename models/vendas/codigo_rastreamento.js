const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const CodRastreamento = database.define('codigo_rastreamento', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    cod_orcamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'COD_ORCAMENTO',
    },
    cod_nf: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'COD_NF',
    },
    cod_rastreio: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'COD_RASTREIO',
    },
    data_coleta: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_COLETA',
    },
    data_previsao_entrega: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_PREVISAO_ENTREGA',
    },
    data_entrega: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_ENTREGA',
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO',
    },
    observacoes: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBSERVACOES',
    },
    valor_declarado: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'VALOR_DECLARADO',
    },
})

module.exports = CodRastreamento;