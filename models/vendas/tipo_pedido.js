const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

const TipoPedido = database.define('tipos_pedidos', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    tipo: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'TIPO',
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        default: Date.now(),
        field: 'DATA_CADASTRO',
    },
    ativo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 1,
        field: 'ATIVO',
        get: () => {
            var val = this.getDataValue('ativo');
            return val == 1 ? 'S' : 'N';
        },
        set: (val) => {
            this.setDataValue('ativo', val == 'S' ? 1 : 0);
        }
    },
    site: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        default: 'N',
        field: 'SITE',
    },
    mercos_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'MERCOS_ID',
    },
    codigo_externo: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'CODIGO_EXTERNO',
    },
    compras: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'COMPRAS',
    },
    vendas: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'VENDAS',
    },
    saxweb_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SAXWEB_ID',
    },
    dias_parcela_faturamento: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'DIAS_PARCELA_FATURAMENTO',
    },
})

module.exports = TipoPedido;