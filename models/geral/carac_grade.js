const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const ItensCarac = require('../geral/itens_carac');

const CaracGrade = database.define('carac_grade', {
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
    site: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'SITE'
    },
    magento_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'MAGENTO_ID'
    },
    wapstore_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'WAPSTORE_ID'
    },
    caracteristica_wapstore_id: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'CARACTERISTICA_WAPSTORE_ID'
    }
})

CaracGrade.hasMany(ItensCarac, { foreignKey: "carac" });


module.exports = CaracGrade;