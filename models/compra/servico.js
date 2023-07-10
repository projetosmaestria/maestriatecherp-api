const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const Servico = database.define('cad_serv', {    
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    aplicacao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'APLICACAO',
    },
    grupo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'GRUPO',
    },
    marca_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'MARCA'
    },
    tipo_serv: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'TIPO_SERV'
    },
    valor: {
        type: Sequelize.DOUBLE,
        allowNull: false,
        default: 0,
        field: 'VALOR'
    },
    garantia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'GARANTIA'
    },
    ult_custo: {
        type: Sequelize.FLOAT,
        allowNull: false,
        default: 0,
        field: 'ULT_CUSTO'
    },
    custo_medio: {
        type: Sequelize.FLOAT,
        allowNull: false,
        default: 0,
        field: 'CUSTO_MEDIO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    ativo: {
        type: Sequelize.ENUM(['S','N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    }
})

module.exports = Servico;
