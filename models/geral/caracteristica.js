const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const CaracteristicasGrade = require('../geral/caracteristicas_grade');

const Caracteristica = database.define('caracteristicas', {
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
    unidade: {
        type: Sequelize.CHAR(3),
        allowNull: false,
        field: 'UNIDADE'
    },
    utilizada_calculo_peso: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'N',
        field: 'UTILIZADA_CALCULO_PESO'
    },
    utilizada_calculo_volume: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'N',
        field: 'UTILIZADA_CALCULO_VOLUME'
    },
    tipo: {
        type: Sequelize.ENUM(['NUMERO', 'TEXTO']),
        allowNull: false,
        defaultValue: 'NUMERO',
        field: 'TIPO'
    }
})

Caracteristica.hasMany(CaracteristicasGrade, { foreignKey: "carac" });


module.exports = Caracteristica;