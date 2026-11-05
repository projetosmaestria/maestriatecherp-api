const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

/*
 * Tributações > Detalhamentos GNRe (código do detalhamento da receita por UF, usado na guia GNRe).
 * Como nos demais models, `codigo` é a chave (coluna ID); o código do detalhamento na SEFAZ (coluna CODIGO)
 * é `codigo_gnre`.
 */
const DetalhamentoGnre = database.define('detalhamentos_gnre', {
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
    uf: { type: Sequelize.STRING(2), allowNull: false, field: 'UF' },
    codigo_gnre: { type: Sequelize.STRING(10), allowNull: true, field: 'CODIGO' },
    descricao: { type: Sequelize.STRING(200), allowNull: false, field: 'DESCRICAO' },
}, {
    timestamps: false,
    freezeTableName: true,
})

module.exports = DetalhamentoGnre;
