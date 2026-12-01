const Sequelize = require('sequelize');
const database = require('../../databases/sq_producao');

const AjusteEmpenho = database.define('ajuste_empenho', {
    producao: {
        type: Sequelize.INTEGER,
        allowNull: false,
        primaryKey: true,
        field: 'PRODUCAO',
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PRODUTO',
    },
    setor: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SETOR',
    },
    item: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ITEM',
    },
    custo: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'CUSTO',
    },
    quantidade: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'QUANTIDADE',
    }
});

AjusteEmpenho.removeAttribute('id');

module.exports = AjusteEmpenho;
