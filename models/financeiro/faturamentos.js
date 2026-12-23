const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Faturamento = database.define('cad_nf', {
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FILIAL',
    },
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    serie: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SERIE'
    },
    transacao: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'TRANSACAO'
    },
    depart: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'DEPART'
    },
    centro_custo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CENTRO_CUSTO'
    },
    numero_nf: {
        type: Sequelize.BIGINT,
        allowNull: false,
        field: 'NUMERO_NF'
    },
    cli_for: {
        type: Sequelize.CHAR,
        allowNull: false,
        field: 'CLI_FOR'
    },
    codigo_cli_for: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CODIGO_CLI_FOR'
    },
    endereco_cli_for: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ENDERECO_CLI_FOR',
    },
    numero_cli_for: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NUMERO_CLI_FOR',
    },
    complemento_cli_for: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'COMPLEMENTO_CLI_FOR',
    },
    bairro_cli_for: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'BAIRRO_CLI_FOR',
    },
    cidade_cli_for: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CIDADE_CLI_FOR',
    },
    estado_cli_for: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ESTADO_CLI_FOR',
    },
    cep_cli_for: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CEP_CLI_FOR',
    },
    dt_saida_entrada: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_SAIDA_ENTRADA'
    },
    hora_saida_entrada: {
        type: Sequelize.TIME,
        allowNull: false,
        default: '00:00:00',
        field: 'HORA_SAIDA_ENTRADA',
    },
    total_produtos: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'TOTAL_PRODUTOS'
    },
    total_servicos: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'TOTAL_SERVICOS'
    },
    desc_prod: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'DESC_PROD'
    },
    desc_serv: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'DESC_SERV'
    },
    vendedor_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'VEND1'
    },
    usuario_faturamento_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'USUARIO_FATURAMENTO_ID'
    },
    total_nf: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'TOTAL_NF'
    },
    observacoes: {
        type: Sequelize.TEXT,
        allowNull: true,
        defaultValue: '',
        field: 'OBSERVACOES'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    data_emissao: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_EMISSAO'
    },
    val_prod_manip: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VAL_PROD_MANIP',
    },
    base_icms: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'BASE_ICMS',
    },
    valor_icms: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_ICMS',
    },
    situacao_nfe: {
        type: Sequelize.ENUM('N', 'T', 'R', 'P', 'A', 'D', 'C'),
        allowNull: false,
        default: 'N',
        field: 'SITUACAO_NFE',
    },
    transportador_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TRANSPORTADORA'
    },
    frete: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'FRETE'
    },
    valor_frete: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        defaultValue: 0,
        field: 'VALOR_FRETE',
    },
    valor_seguro: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        defaultValue: 0,
        field: 'VALOR_SEGURO',
    },
    pedido: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'PEDIDO'
    },
    indicador_presenca: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'INDICADOR_PRESENCA'
    },
}, {
    tableName: 'cad_nf',
    timestamps: false
});

// Método para associar os relacionamentos
Faturamento.associate = (models) => {
    Faturamento.belongsTo(models.Serie, {
        foreignKey: 'serie',
        targetKey: 'codigo',
        as: 'serie_info'
    });
    
    Faturamento.belongsTo(models.Cliente, {
        foreignKey: 'codigo_cli_for',
        targetKey: 'codigo',
        as: 'cliente_info',
        constraints: false,
        scope: {
            cli_for: 'C'
        }
    });
    
    Faturamento.belongsTo(models.Fornecedor, {
        foreignKey: 'codigo_cli_for',
        targetKey: 'codigo',
        as: 'fornecedor_info',
        constraints: false,
        scope: {
            cli_for: 'F'
        }
    });
};

module.exports = Faturamento;