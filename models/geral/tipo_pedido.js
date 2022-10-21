const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const TipoPedido = database.define('tipos_pedidos', {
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
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TIPO'
    },
    compras: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'COMPRAS'
    },
    vendas: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'VENDAS'
    },
    dias_parcela_faturamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: '0',
        field: 'DIAS_PARCELA_FATURAMENTO'
    },
    ativo: {
        type: Sequelize.ENUM(['1', '0']),
        allowNull: false,
        defaultValue: '1',
        field: 'ATIVO',
        get: function () {
            return (this.getDataValue('ativo') == 1) ? 'S' : 'N';
        }
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO',
        get: function () {
            return require('moment').utc(this.getDataValue('data_cadastro')).format('YYYY-MM-DD');
        }
    }
})

module.exports = TipoPedido;