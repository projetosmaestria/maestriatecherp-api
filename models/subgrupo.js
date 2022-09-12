const Sequelize = require('sequelize');
const database = require('../databases/sq_publico');

const Subgrupo = database.define('subgrupos', {
    ID: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true
    },
    CODIGO: {
        type: Sequelize.INTEGER,
        allowNull: false
    },
    COD_GRUPO: {
        type: Sequelize.INTEGER,
        allowNull: false
    },
    DESCRICAO: {
        type: Sequelize.STRING,
        allowNull: false
    },
    ATIVO: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S'
    }
});

/*Subgrupo.associate = (model) => {
    Subgrupo.belongsTo(model.Grupo, {
        foreignKey: 'COD_GRUPO'
    });
};*/

module.exports = Subgrupo;