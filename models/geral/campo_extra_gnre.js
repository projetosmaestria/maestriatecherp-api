const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

/*
 * Tributações > Campos extras GNRe (campo extra exigido pela UF na guia GNRe, ligado a uma receita).
 * Como nos demais models, `codigo` é a chave (coluna ID); o código do campo na SEFAZ (coluna CODIGO) é
 * `codigo_gnre`.
 */
const CampoExtraGnre = database.define('campoextra_gnre', {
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
    receita: { type: Sequelize.STRING(10), allowNull: true, field: 'RECEITA' },
    codigo_gnre: { type: Sequelize.STRING(10), allowNull: true, field: 'CODIGO' },
    descricao: { type: Sequelize.STRING(200), allowNull: false, field: 'DESCRICAO' },
    tipo: { type: Sequelize.STRING(30), allowNull: true, field: 'TIPO_CAMPOEXTRA' },
}, {
    timestamps: false,
    freezeTableName: true,
})

module.exports = CampoExtraGnre;
