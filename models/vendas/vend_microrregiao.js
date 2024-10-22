const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const VendMicrorregiao = database.define('vend_microrregiao', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    vendedor_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'VENDEDOR_ID'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    // cidade: {
    //     type: Sequelize.STRING,
    //     allowNull: false,
    //     field: 'CIDADE'
    // },
    // estado: {
    //     type: Sequelize.STRING,
    //     allowNull: false,
    //     field: 'UF'
    // },
    // cep_inicial: {
    //     type: Sequelize.STRING,
    //     allowNull: false,
    //     field: 'CEP_INICIAL'
    // },
    // cep_final: {
    //     type: Sequelize.STRING,
    //     allowNull: false,
    //     field: 'CEP_FINAL'
    // },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    ativo: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    }
})

module.exports = VendMicrorregiao;