const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Enderecamento = require('./enderecamento');
const Produto = require('../compra/produto');

const VinculoProdEnderRequisicao = database.define('vinculo_prod_ender_requisicao', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'id'
    },
    enderecamento_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'enderecamento_id'
    },
    produto_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'produto_id'
    },
    data_requisicao: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: Sequelize.NOW,
        field: 'data_requisicao'
    },
    situacao: {
        type: Sequelize.ENUM('P', 'F'),
        allowNull: false,
        defaultValue: 'P',
        field: 'situacao'
    }
}, {
    tableName: 'vinculo_prod_ender_requisicao',
    timestamps: false
});

const EnderecamentoArea = require('./enderecamento_area');
const EnderecamentoSetor = require('./enderecamento_setor');

VinculoProdEnderRequisicao.belongsTo(Enderecamento, { foreignKey: 'enderecamento_id', as: 'enderecamento' });

// Sincroniza as tabelas na ordem de dependência das chaves estrangeiras
async function sincronizarTabelas() {
    try {
        await EnderecamentoArea.sync({ alter: true });
        await EnderecamentoSetor.sync({ alter: true });
        await Enderecamento.sync({ alter: true });
        await VinculoProdEnderRequisicao.sync({ alter: true });
    } catch (error) {
        // Registra a falha de sincronização sem interromper o processo da API
        console.error("Erro ao sincronizar tabelas de endereçamento:", error.message || error);
    }
}

// Sincroniza na primeira consulta de cada empresa (o banco depende da empresa da requisição)
require('../../databases/fachada').aoAbrirEmpresa(() => sincronizarTabelas().catch(err => {
    console.error("Falha na inicialização da sincronização de endereçamento:", err.message || err);
}));

module.exports = VinculoProdEnderRequisicao;

