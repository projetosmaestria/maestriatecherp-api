const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const TabelaPrecoProduto = database.define('prod_tabprecos', {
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
    tabela: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'TABELA',
        get: function () {
            var tabela = this.getDataValue('tabela');
            return helper.verificarCodificarPk(tabela);
        }
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PRODUTO',
        get: function () {
            var produto = this.getDataValue('produto');
            return helper.verificarCodificarPk(produto);
        }
    },
    lbv: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        defaultValue: 0,
        field: 'LBV',
    },
    lbc: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        defaultValue: 0,
        field: 'LBC',
    },
    preco: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'PRECO',
    },
    promocao: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        defaultValue: 0,
        field: 'PROMOCAO',
    },
    valid_prom: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW,
        field: 'VALID_PROM',
    },
    perc_lbv_promocao: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        defaultValue: 0,
        field: 'PERC_LBV_PROMOCAO',
    },
    perc_lbc_promocao: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        defaultValue: 0,
        field: 'PERC_LBC_PROMOCAO',
    },
    validade_preco_normal: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'VALIDADE_PRECO_NORMAL',
    },
    preco_minimo: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'PRECO_MINIMO',
    },
    nivel: {
        type: Sequelize.CHAR,
        allowNull: true,
        field: 'NIVEL',
    },
    promocional_marcado: {
        type: Sequelize.ENUM("S","N"),
        allowNull: true,
        defaultValue: "N",
        field: 'PROMOCIONAL_MARCADO',
    }
})

module.exports = TabelaPrecoProduto;