const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const Marca_Veiculo = database.define('cad_marc', {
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
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 'S',
        field: 'SINCRONIZADO'
    },
})

module.exports = Marca_Veiculo;