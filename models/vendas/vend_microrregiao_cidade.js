const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const VendMicrorregiaoCidade = database.define('vend_microrregiao_cidade', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
    },
    vend_microrregiao_id: { type: Sequelize.INTEGER, allowNull: false },
    ibge: { type: Sequelize.INTEGER, allowNull: false },
    cidade: { type: Sequelize.STRING, allowNull: false },
    estado: { type: Sequelize.STRING, allowNull: false }
})

module.exports = VendMicrorregiaoCidade;