const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Departamento = database.define('departamento', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'DESCRICAO'
    },
    ativo: {
        type: Sequelize.TINYINT,
        allowNull: false,
        defaultValue: -1,
        field: 'ATIVO'
    }
}, {
    timestamps: false,
    freezeTableName: true
});

module.exports = Departamento;
