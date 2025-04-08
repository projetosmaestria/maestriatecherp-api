const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const Modelo_Veiculo = database.define('cad_mode', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            var codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    marca: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'MARCA'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: '0',
        field: 'SINCRONIZADO'
    },
})

module.exports = Modelo_Veiculo;