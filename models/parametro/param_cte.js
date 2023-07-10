const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const ParamCTe = database.define('param_cte', {
    codigo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO'
    },
    local_arq: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'LOCAL_ARQ'
    }
})

module.exports = ParamCTe;