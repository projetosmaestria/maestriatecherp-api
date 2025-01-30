const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const TipoOS = database.define('tipos_os', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'DESCRICAO',
    }
})

module.exports = TipoOS;