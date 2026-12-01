const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Mvto_tributos = database.define('mvto_tributos', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    chave_mvto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CHAVE_MVTO',
    },
    prod_serv: {
        type: Sequelize.ENUM('P', 'S'),
        allowNull: false,
        field: 'PROD_SERV',
    },
    item: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ITEM',
    },
    ent_sai: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ENT_SAI',
    },
    produto_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PRODUTO',
    },
    base_ipi: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'BASE_IPI',
    },
    valor_ipi: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_IPI',
    },
    base_icms: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'BASE_ICMS',
    },
    valor_icms: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_ICMS',
    },
    valor_difer: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_DIFER',
    },
    valor_pis: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_PIS',
    },
    valor_cofins: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_COFINS',
    },
    base_iss: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'BASE_ISS',
    },
    valor_iss: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_ISS',
    },
    base_pis: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'BASE_PIS',
    },
    base_cofins: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'BASE_COFINS',
    },
})

module.exports = Mvto_tributos;