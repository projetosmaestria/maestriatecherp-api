const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const FotosSeparacao = database.define('fotos_separacao', {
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
    movimento_pro_orca_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'MOVIMENTO_PRO_ORCA_ID'
    },
    orcamento_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'ORCAMENTO_ID'
    },
    // V = pedido de venda (cad_orca), C = pedido de compra (cad_comp: conferência do recebimento)
    tipo_pedido: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'V',
        field: 'TIPO_PEDIDO'
    },
    sequencia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SEQUENCIA'
    },
    nome_arquivo: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME_ARQUIVO'
    },
    caminho_arquivo: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'CAMINHO_ARQUIVO'
    }
}, {
    tableName: 'fotos_separacao',
    timestamps: false
});

module.exports = FotosSeparacao;
