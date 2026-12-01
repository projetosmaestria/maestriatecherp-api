const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const RedeGrupo = database.define('redes_grupos', {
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
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    email: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '',
        field: 'EMAIL'
    },
    // Centro de custo (banco _principal) da rede: único por rede; nulo = sem vínculo
    centro_custo_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CENTRO_CUSTO_ID'
    }
})

module.exports = RedeGrupo;