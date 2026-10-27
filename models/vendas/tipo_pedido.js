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
        field: 'DATA_CADASTRO',
    },
    // 1 = ativo, 0 = inativo (as telas de vendas filtram com ativo=1)
    ativo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 1,
        field: 'ATIVO',
    },
    site: {
        type: Sequelize.ENUM('S','N'),
        allowNull: true,
        defaultValue: 'N',
        field: 'SITE',
    },
    codigo_externo: {
        type: Sequelize.STRING(10),
        allowNull: true,
        field: 'CODIGO_EXTERNO',
    },
    compras: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        defaultValue: 'N',
        field: 'COMPRAS',
    },
    vendas: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        defaultValue: 'N',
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
    obrigatorio_anexo_pedido: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        defaultValue: 'N',
        field: 'OBRIGATORIO_ANEXO_PEDIDO',
    },
})

module.exports = TipoPedido;