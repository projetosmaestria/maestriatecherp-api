const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const RegraCFOP = database.define('regras_cfop', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    cfop: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '000',
        field: 'CFOP',
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'DESCRICAO'
    },
    aplicacao: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'APLICACAO'
    },
    subst_tribut: {
        type: Sequelize.ENUM('*', 'N', 'S'),
        allowNull: false,
        defaultValue: '*',
        field: 'SUBST_TRIBUT',
    },
    dominio: {
        type: Sequelize.ENUM('*', 'E', 'I', 'N'),
        allowNull: false,
        defaultValue: '*',
        field: 'DOMINIO',
    },
    contrib: {
        type: Sequelize.ENUM('*', 'N', 'S'),
        allowNull: false,
        defaultValue: '*',
        field: 'CONTRIB',
    },
    aplic_prod: {
        type: Sequelize.ENUM('N', 'G', 'C', 'E'),
        allowNull: false,
        defaultValue: 'N',
        field: 'APLIC_PROD',
    },
    subaplic_prod: {
        type: Sequelize.ENUM('C', 'G', 'P'),
        allowNull: false,
        defaultValue: 'C',
        field: 'SUBAPLIC_PROD',
    },
    grupo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'GRUPO',
    },
    subgrupo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SUBGRUPO',
    },
    marca: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'MARCA',
    },
    class_fiscal: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CLASS_FISCAL',
    },
    fornecedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'FORNECEDOR',
    },
    tipo_prod: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 'SSSSSSSSSS',
        field: 'TIPO_PROD',
    },
    aplic_serv: {
        type: Sequelize.ENUM('N', 'G', 'E'),
        allowNull: false,
        defaultValue: 'N',
        field: 'APLIC_SERV',
    },
    subaplic_serv: {
        type: Sequelize.ENUM('G', 'S'),
        allowNull: false,
        defaultValue: 'S',
        field: 'SUBAPLIC_SERV',
    },
    ativ_dest: {
        type: Sequelize.ENUM('*', 'D', 'I', 'O', 'M', 'E', 'F', 'P', 'R', 'U'),
        allowNull: false,
        defaultValue: '*',
        field: 'ATIV_DEST',
    },
    ativ_emit: {
        type: Sequelize.ENUM('*', 'D', 'I', 'O', 'M', 'E', 'F', 'P', 'R', 'U'),
        allowNull: false,
        defaultValue: '*',
        field: 'ATIV_EMIT',
    },
    ent_sai: {
        type: Sequelize.ENUM('E', 'S'),
        allowNull: false,
        defaultValue: 'E',
        field: 'ENT_SAI',
    },
    consid_invent: {
        type: Sequelize.ENUM('N', 'S'),
        allowNull: false,
        defaultValue: 'S',
        field: 'CONSID_INVENT',
    },
    ativo: {
        type: Sequelize.ENUM('N', 'S'),
        allowNull: false,
        defaultValue: 'N',
        field: 'ATIVO',
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SINCRONIZADO'
    },
    suf_dest: {
        type: Sequelize.ENUM('*', 'N', 'S'),
        allowNull: false,
        defaultValue: '*',
        field: 'SUFR_DEST',
    }
})

module.exports = RegraCFOP;