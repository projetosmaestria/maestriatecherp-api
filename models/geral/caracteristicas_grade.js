const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const CaracteristicasGrade = database.define('caracteristicas_grade', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            var codigo = this.getDataValue('id');
            return helper.verificarCodificarPk(codigo);
        }
    },
    grade_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'GRADE_ID'
    },
    carac: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CARAC'
    },
    valor: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'VALOR'
    }
})

module.exports = CaracteristicasGrade;