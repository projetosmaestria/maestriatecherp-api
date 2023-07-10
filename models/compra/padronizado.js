const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Padronizado = database.define('cad_padr', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        default: 0,
        field: 'DESCRICAO',
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    prod_serv: {
        type: Sequelize.CHAR,
        allowNull: false,
        defalut: 'P',
        field: 'PROD_SERV'
    },
    ativo: {
        type: Sequelize.CHAR,
        allowNull: true,
        defalut: 'S',
        field: 'ATIVO'
    },
    valor_total: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        defalut: 0,
        field: 'VALOR_TOTAL'
    },
    marca_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defalut: 0,
        field: 'MARCA_ID'
    },
    grupo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defalut: 0,
        field: 'GRUPO_ID'
    },
    subgrupo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defalut: 0,
        field: 'SUBGRUPO_ID'
    },
    garantia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defalut: 0,
        field: 'GARANTIA'
    },/*
    observacoes1: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'OBSERVACOES1',
    },
    observacoes2: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'OBSERVACOES2',
    },
    observacoes3: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'OBSERVACOES3',
    },*/
    peso: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'PESO'
    },
})

module.exports = Padronizado;