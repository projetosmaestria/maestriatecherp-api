const Sequelize = require('sequelize');
const database = require('../../databases/sq_producao');

// Define o modelo de importação de estrutura de engenharia no banco de producao
const import_estrutura = database.define('import_estrutura', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    pedido_id: {
        type: Sequelize.STRING(50),
        allowNull: false,
        field: 'PEDIDO_ID'
    },
    produto_id: {
        type: Sequelize.STRING(50),
        allowNull: false,
        field: 'PRODUTO_ID'
    },
    data_importacao: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW,
        field: 'DATA_IMPORTACAO'
    }
});

// Sincroniza a tabela com o banco de dados caso ela não exista
import_estrutura.sync();

module.exports = import_estrutura;
