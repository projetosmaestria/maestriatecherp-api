const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

// Cadastros > Seguradoras (seguro da carga informado no MDF-e)
const Seguradora = database.define('seguradora', {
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
    nome: { type: Sequelize.STRING(100), allowNull: false, field: 'NOME' },
    cnpj: { type: Sequelize.STRING(20), allowNull: true, field: 'CNPJ' },
    nome_responsavel: { type: Sequelize.STRING(100), allowNull: true, field: 'NOME_RESPONSAVEL' },
    cpf_responsavel: { type: Sequelize.STRING(20), allowNull: true, field: 'CPF_RESPONSAVEL' },
    numero_apolice: { type: Sequelize.STRING(20), allowNull: true, field: 'NUMERO_APOLICE' },
    numero_averbacao: { type: Sequelize.STRING(50), allowNull: true, field: 'NUMERO_AVERBACAO' },
    data_cadastro: { type: Sequelize.DATEONLY, allowNull: false, field: 'DATA_CADASTRO' },
}, {
    timestamps: false,
    freezeTableName: true,
})

module.exports = Seguradora;
