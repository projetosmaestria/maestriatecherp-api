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
            var codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PRODUTO',
        get: function () {
            var codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    lbv: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'LBV',
    },
    lbc: {
        type: Sequelize.DECIMAL,
        allowNull: false,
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
        field: 'PROMOCAO',
    },
    valid_prom: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'VALID_PROM',
    },
    perc_lbv_promocao: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'PERC_LBV_PROMOCAO',
    },
    perc_lbc_promocao: {
        type: Sequelize.DECIMAL,
        allowNull: false,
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