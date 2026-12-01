const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const Motorista_veiculo = database.define('motorista_veiculo', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            var id = this.getDataValue('id');
            return helper.verificarCodificarPk(id);
        }
    },
    motorista_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'MOTORISTA_ID'
    },
    veiculo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'VEICULO_ID'
    },
    ativo: {
        type: Sequelize.ENUM(['SIM', 'NAO']),
        allowNull: false,
        defaultValue: 'SIM',
        field: 'ATIVO'
    },
})

module.exports = Motorista_veiculo;