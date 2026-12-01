const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');

const mvConta = database.define('mv_conta', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    conta: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CONTA'
    },
    data_mvto: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_MVTO'
    },
    credito_debito: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CREDITO_DEBITO'
    },
    valor: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR'
    },
    historico: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'HISTORICO'
    },
    centro_custo: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'CENTRO_CUSTO'
    },
    conciliado: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CONCILIADO'
    },
    data_conciliacao: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CONCILIACAO'
    },
    id_projeto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ID_PROJETO'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SINCRONIZADO'
    },
    id_atividade: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ID_ATIVIDADE'
    },
    lig_id_centrocusto: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'LIG_ID_CENTROCUSTO'
    },
    lancamento_direto: {
        type: Sequelize.CHAR,
        allowNull: false,
        default: 'N',
        field: 'LANCAMENTO_DIRETO'
    },
    competencia: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'COMPETENCIA'
    },
    depart: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'DEPART'
    }
})

module.exports = mvConta;