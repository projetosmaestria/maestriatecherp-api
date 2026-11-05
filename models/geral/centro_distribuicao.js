const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

// Cadastros > Centros de distribuição (usados pelas integrações Precode, Tray, TrayCorp, Intelipost e Web Continental)
const CentroDistribuicao = database.define('centro_distribuicao', {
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
    descricao: { type: Sequelize.STRING(100), allowNull: false, field: 'DESCRICAO' },
    data_cadastro: { type: Sequelize.DATE, allowNull: false, field: 'DATA_CADASTRO' },
    ativo: { type: Sequelize.STRING(1), allowNull: false, defaultValue: 'S', field: 'ATIVO' },
    traycorp_id: { type: Sequelize.INTEGER, allowNull: true, field: 'TRAYCORP_ID' },
    precode_id: { type: Sequelize.STRING(50), allowNull: true, field: 'PRECODE_ID' },
    intelipost_id: { type: Sequelize.STRING(50), allowNull: true, field: 'INTELIPOST_ID' },
}, {
    timestamps: false,
    freezeTableName: true,
})

module.exports = CentroDistribuicao;
