const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

// Cadastros > Garantias (vinculadas aos produtos e às grades por GARANTIA_ID)
const Garantia = database.define('garantia', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            return helper.verificarCodificarPk(this.getDataValue('codigo'));
        }
    },
    descricao: {
        type: Sequelize.STRING(255),
        allowNull: false,
        field: 'DESCRICAO'
    },
}, {
    timestamps: false,
    freezeTableName: true,
})

module.exports = Garantia;
