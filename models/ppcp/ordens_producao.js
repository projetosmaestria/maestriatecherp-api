const Sequelize = require('sequelize');
const database = require('../../databases/sq_producao');
const helper = require('../../utils/helper.util');

// Define o model para a tabela producoes
const OrdensProducao = database.define('producoes', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            // Ofusca o ID primário para o tráfego da API
            var codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'PRODUTO'
    },
    quantidade: {
        type: Sequelize.DECIMAL(16, 7),
        allowNull: false,
        defaultValue: 0.0000000,
        field: 'QUANTIDADE'
    },
    lote: {
        type: Sequelize.STRING(20),
        allowNull: false,
        defaultValue: '',
        field: 'LOTE'
    },
    inicio: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'INICIO'
    },
    previsao: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'PREVISAO'
    },
    urgente: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'N',
        field: 'URGENTE'
    },
    observacoes: {
        type: Sequelize.TEXT,
        allowNull: false,
        field: 'OBSERVACOES'
    },
    situacao: {
        type: Sequelize.ENUM('A', 'E'),
        allowNull: false,
        defaultValue: 'A',
        field: 'SITUACAO'
    },
    termino: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'TERMINO'
    },
    cod_producao: {
        type: Sequelize.STRING(7),
        allowNull: false,
        defaultValue: '',
        field: 'COD_PRODUCAO'
    },
    usuario_inspecao: {
        type: Sequelize.STRING(55),
        allowNull: true,
        field: 'usuario_inspecao'
    },
    data_inspecao: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'data_inspecao'
    },
    obs_inspecao: {
        type: Sequelize.STRING(1024),
        allowNull: true,
        defaultValue: '',
        field: 'obs_inspecao'
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'FILIAL'
    },
    lote_producao: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'LOTE_PRODUCAO'
    },
    referencia: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'referencia'
    },
    setor_produto_acabado_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'SETOR_PRODUTO_ACABADO_ID'
    },
    producao_usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PRODUCAO_USUARIO_ID'
    }
});

module.exports = OrdensProducao;
