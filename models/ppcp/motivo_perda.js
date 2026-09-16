const Sequelize = require('sequelize');
const database = require('../../databases/sq_producao');
const helper = require('../../utils/helper.util');

const MotivoPerda = database.define('motivo_perda', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            const codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    }
}, {
    tableName: 'motivo_perda',
    timestamps: false,
    freezeTableName: true
});

module.exports = MotivoPerda;
