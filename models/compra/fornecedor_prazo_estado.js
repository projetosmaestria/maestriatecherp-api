const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const FornecedorPrazoEstado = database.define('for_prazoporestado', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    id_fornecedor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'LIG_ID_FORNECEDOR',
    },
    estado: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ESTADO',
    },
    prazo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PRAZO',
    },
    capital_interior: {
        type: Sequelize.ENUM('CAPITAL','INTERIOR'),
        allowNull: false,
        field: 'CAPITAL_INTERIOR'
    }
})

module.exports = FornecedorPrazoEstado;


