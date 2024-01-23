const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Pendencia = database.define('pendencias_integracao', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID'
    },
    objeto: {
        type: Sequelize.ENUM('CLIENTE', 'CONDICAO_PAGAMENTO', 'ENDERECO', 'FORNECEDOR', 'PRODUTO', 'TABELA_PRECO', 'COLABORADOR', 'PRECO_PRODUTO', 'ESTOQUE_PRODUTO', 'TURMA', 'NOTA_FISCAL', 'TIPO_PEDIDO', 'VENDEDOR', 'MARCA_PRODUTO', 'CATEGORIA_PRODUTO', 'FOTO_PRODUTO', 'RASTREIO_TRANSPORTADORA', 'STATUS_PEDIDO', 'GRUPO_PRODUTO', 'SUBGRUPO_PRODUTO', 'TABELA_PRECO_CLIENTE', 'VENDEDOR_USUARIO_CLIENTE', 'CONDICAO_PAGAMENTO_CLIENTE', 'TIPO_RECEBIMENTO', 'STATUS', 'CONTA_RECEBER', 'GRADE', 'FOTO_GRADE', 'CONDICAO_PARCELAMENTO', 'EXPEDICAO_NOTA_FISCAL', 'ACEITE_PEDIDO', 'PEDIDO_VENDA', 'PEDIDO_COMPRA', 'CARACTERISTICA_GRADE', 'XML_NOTA_FISCAL', 'POSTAGEM_REVERSA', 'PEDIDO_CANCELADO_FILA', 'REGISTRO_PEDIDO_PLP', 'STATUS_PRODUTO', 'STATUS_GRADE', 'PEDIDO_FULFILLMENT_FILA', 'ACEITE_PEDIDO_NOTA_FISCAL', 'ALTERACAO_PEDIDO_VENDA', 'SETOR_ESTOQUE', 'INUTILIZACAO_SERIE', 'PRECO_PROMOCIONAL', 'CONTA_PAGAR', 'CANCELAMENTO_PEDIDO', 'PADRONIZADO', 'FOTO_PADRONIZADO', 'ESTOQUE_PADRONIZADO', 'LEAD', 'ANUNCIO_PRODUTO', 'ANUNCIO_PADRONIZADO', 'BALANCA'),
        allowNull: false,
        default: 'CLIENTE',
        field: 'OBJETO'
    },
    id_objeto: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ID_OBJETO'
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW(),
        field: 'DATA_CADASTRO'
    },
    id_usuario: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ID_USUARIO'
    },
    api: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'API'
    },
    prioridade: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PRIORIDADE'
    },
    empresa_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'EMPRESA_ID'
    },
    tabela_preco_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TABELA_PRECO_ID'
    }
});

module.exports = Pendencia;