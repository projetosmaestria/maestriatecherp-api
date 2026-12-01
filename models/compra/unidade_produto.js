const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const UnidadeProduto = database.define('unid_prod', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO'
    },
    sigla: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SIGLA'
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'PRODUTO',
    },
    fracionavel: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'S',
        field: 'FRACIONAVEL'
    },
    fator_val: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 1,
        field: 'FATOR_VAL'
    },
    fator_qtde: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 1,
        field: 'FATOR_QTDE'
    },
    padr_ent: {
        type: Sequelize.CHAR,
        allowNull: false,
        default: 'N',
        field: 'PADR_ENT'
    },
    padr_sai: {
        type: Sequelize.CHAR,
        allowNull: false,
        default: 'N',
        field: 'PADR_SAI'
    }
})

module.exports = UnidadeProduto;
