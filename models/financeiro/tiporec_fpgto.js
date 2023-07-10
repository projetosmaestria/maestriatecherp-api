const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const TiporecFpgto = database.define('tiporec_fpgto', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    forma_pgto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FORMA_PGTO'
    },
    tipo_rec: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'TIPO_REC'
    },
    taxa: {
        type: Sequelize.DECIMAL(5, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'TAXA'
    }
});

module.exports = TiporecFpgto;