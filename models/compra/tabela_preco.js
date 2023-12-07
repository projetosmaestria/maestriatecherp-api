const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const TabelaPrecoProduto = require('./tabela_precos_produtos')
const TabelaPrecoCliente = require('./tabela_precos_clientes');
const TabelaPrecoVendedor = require('../vendas/tabela_preco_vendedor');

const TabelaPreco = database.define('tab_precos', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            var id = this.getDataValue('id');
            return helper.verificarCodificarPk(id);
        }
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'DESCRICAO'
    },
    ajuste_custo: {
        type: Sequelize.ENUM("L","P"),
        allowNull: false,
        defaultValue: "P",
        field: 'AJUSTE_CUSTO',
    },
    ajuste_desc: {
        type: Sequelize.ENUM("P","V"),
        allowNull: false,
        defaultValue: "V",
        field: 'AJUSTE_DESC',
    },
    padrao: {
        type: Sequelize.ENUM("S","N"),
        allowNull: false,
        defaultValue: "N",
        field: 'PADRAO',
    },
    consulta1: {
        type: Sequelize.ENUM("S","N"),
        allowNull: false,
        defaultValue: "N",
        field: 'CONSULTA1',
    },
    consulta2: {
        type: Sequelize.ENUM("S","N"),
        allowNull: false,
        defaultValue: "N",
        field: 'CONSULTA2',
    },
    percentual_reajuste_tabela_base: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'PERCENTUAL_REAJUSTE_TABELA_BASE',
    },
    tabela_base_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TABELA_BASE_ID',
    },
    codigo_externo: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'CODIGO_EXTERNO',
    },
    tipo_reajuste_tabela_base: {
        type: Sequelize.ENUM('VALOR','PERCENTUAL'),
        allowNull: false,
        defaultValue: "PERCENTUAL",
        field: 'TIPO_REAJUSTE_TABELA_BASE',
    },
    valor_reajuste_tabela_base: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'VALOR_REAJUSTE_TABELA_BASE',
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    ativo: {
        type: Sequelize.ENUM("S","N"),
        allowNull: false,
        defaultValue: "S",
        field: 'ATIVO',
    }
})


TabelaPreco.hasMany(TabelaPrecoProduto, { foreignKey: "tabela" });
TabelaPrecoProduto.belongsTo(TabelaPreco, { foreignKey: "tabela" });

TabelaPreco.hasMany(TabelaPrecoCliente, { foreignKey: "cod_tabela" });
TabelaPrecoCliente.belongsTo(TabelaPreco, { foreignKey: "cod_tabela" });
TabelaPrecoVendedor.belongsTo(TabelaPreco, { foreignKey: "cod_tabela" });

module.exports = TabelaPreco;