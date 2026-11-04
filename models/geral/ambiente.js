const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

// Cadastros > Ambientes (ambientes de uma obra, usados nos itens do orçamento e na produção)
const Ambiente = database.define('ambientes', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            return helper.verificarCodificarPk(this.getDataValue('codigo'));
        }
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    setor_estoque_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SETOR_ESTOQUE_ID'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: '0',
        field: 'SINCRONIZADO'
    },
})

module.exports = Ambiente;
