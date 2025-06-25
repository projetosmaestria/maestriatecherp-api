const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const TransacaoVendedor = require('./transacao_vendedor');

const Transacao = database.define('transacoes', {

    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FILIAL',
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME',
    },
    natureza: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NATUREZA',
    },
    tipo: {
        type: Sequelize.ENUM('L','C','H','D','O','T','V','P'),
        allowNull: false,
        field: 'TIPO',
    },
    ent_sai: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ENT_SAI',
    },
    referenciar: {
        type: Sequelize.ENUM('N','S'),
        allowNull: false,
        field: 'REFERENCIAR',
    },
    gera_financeiro: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'GERA_FINANCEIRO',
    },
    clie_for: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CLI_FOR',
    },
    tribut: {
        type: Sequelize.ENUM('N','S'),
        allowNull: false,
        field: 'TRIBUT',
    },
    produtos: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'PRODUTOS',
    },
    servicos: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'SERVICOS',
    },
    gera_credito: {
        type: Sequelize.ENUM('CREDITO','DEBITO','NAO_GERAR','CONTA_RECEBER','CONTA_PAGAR'),
        allowNull: false,
        field: 'GERA_CREDITO',
    },
    estoque: {
        type: Sequelize.ENUM('S','I','R'),
        allowNull: false,
        field: 'ESTOQUE',
    },
    custo: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CUSTO',
    },    
    serie1: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SERIE1',
    },    
    serie2: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SERIE2',
    },    
    serie3: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SERIE3',
    },    
    serie4: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SERIE4',
    },    
    serie5: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SERIE5',
    },
    ativa: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ATIVA'
    },
    centro_custo: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CENTRO_CUSTO',
    },
    depart: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'DEPART',
    },
    setor: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SETOR',
    },
    tab_precos: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TAB_PRECOS',
    },
    projeto_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PROJETO_ID',
    },
    atividade_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ATIVIDADE_ID',
    },
    tipos_prod: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TIPOS_PROD'
    },
    mov_estoque: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'MOV_ESTOQUE'
    },
    mov_saldo: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'MOV_SALDO'
    },
})

Transacao.hasMany(TransacaoVendedor, { foreignKey: "cod_transacao", as: "transacao_vendedor" });
TransacaoVendedor.belongsTo(Transacao, {
    foreignKey: "cod_transacao"
});

module.exports = Transacao;