const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Pedido = database.define('cad_orca', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    id_interna: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ID_INTERNA',
    },
    cod_externo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'COD_EXTERNO',
    },
    cod_prod_os: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'COD_PROD_OS',
    },
    prioridade: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 2,
        field: 'PRIORIDADE',
    },
    cliente_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CLIENTE',
    },
    logradouro: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ENDERECO_CLI',
    },
    // Número e complemento do endereço de entrega do cliente. Antes se chamavam "numero" e "complemento", nomes
    // repetidos mais abaixo (volumes e complemento do pedido), e por isso nunca eram lidos nem gravados.
    numero_cli: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'NUMERO_CLI',
    },
    complemento_cli: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'COMPLEMENTO_CLI',
    },
    bairro: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'BAIRRO_CLI',
    },
    cidade: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CIDADE_CLI',
    },
    estado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ESTADO_CLI',
    },
    cep: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CEP_CLI',
    },
    codigo_ibge: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CODIGO_IBGE_CLI',
    },
    situacao: {
        type: Sequelize.STRING,
        allowNull: false,
        default: 'EA',
        field: 'SITUACAO',
    },
    data_cancelamento: {
        type: Sequelize.DATE,
        allowNull: false,
        default: '000-00-00',
        field: 'DATA_CANCELAMENTO',
    },
    contato: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'CONTATO',
    },
    frete: {
        type: Sequelize.ENUM('C','F','T','R','D','S'),
        allowNull: false,
        default: 'S',
        field: 'FRETE',
    },
    tabela_id: {
        type: Sequelize.STRING,
        allowNull: true,
        default: null,
        field: 'TABELA_PRECO_ID',
    },
    centro_custo_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'DEPART',
    },
    destacar: {
        type: Sequelize.CHAR,
        allowNull: false,
        default: 'N',
        field: 'DESTACAR',
    },
    data_inicio_separacao: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'DATA_INICIO_SEPARACAO',
    },
    tipo:{
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'TIPO',
    },
    tipo_pedido_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'TIPO_PEDIDO',
    },
    status: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'STATUS',
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'FILIAL',
    },
    filial_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'FILIAL',
    },
    id_projeto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'ID_PROJETO',
    },
    id_atividade: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'ID_ATIVIDADE',
    },
    vendedor_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'VENDEDOR',
    },
    transportadora_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'TRANSPORTADORA',
    },
    valor_seguro: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'VALOR_SEGURO',
    },
    forma_pagamento_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'FORMA_PAGAMENTO',
    },
    setor_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SETOR',
    },
    total_servico: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'TOTAL_SERVICOS',
    },
    per_desconto_servico: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'PER_DESCONTO_SERVICO',
    },
    desconto_servico: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'DESC_SERV',
    },
    total_produtos: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'TOTAL_PRODUTOS',
    },
    per_desconto_produto: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'PER_DESCONTO_PRODUTO',
    },
    desconto_produto: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'DESC_PROD',
    },
    valor_frete: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'VALOR_FRETE',
    },
    outras_despesas: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'OUTRAS_DESPESAS',
    },
    total_geral: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'TOTAL_GERAL',
    },
    peso_bruto: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'PESO_BRUTO',
    },
    peso_liquido: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        field: 'PESO_LIQUIDO',
    },
    quantidade: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'QUANTIDADE',
    },
    quantidade_fiscal: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'QUANTIDADE_FISCAL',
    },
    especie: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ESPECIE',
    },
    marca: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'MARCA',
    },
    // Número dos volumes (frete)
    numero: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NUMERO',
    },

    veiculo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'VEICULO',
    },
    placa_veiculo: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'PLACA_VEICULO',
    },
    estado_veiculo: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ESTADO_VEICULO',
    },
    rntc_veiculo: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'RNTC_VEICULO',
    },

    placa_reboque_1: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'PLACA_REBOQUE_1',
    },
    estado_reboque_1: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ESTADO_REBOQUE_1',
    },
    rntc_reboque_1: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'RNTC_REBOQUE_1',
    },
    placa_reboque_2: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'PLACA_REBOQUE_2',
    },
    estado_reboque_2: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ESTADO_REBOQUE_2',
    },
    rntc_reboque_2: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'RNTC_REBOQUE_2',
    },

    base_ipi: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'BASE_IPI',
    },
    total_ipi: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'TOTAL_IPI',
    },
    subtr_irff: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'SUBTR_IRRF',
    },
    irrf: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'IRRF',
    },
    subtr_inss: {
        type: Sequelize.ENUM('S','N'),
        allowNull: false,
        default: 'N',
        field: 'SUBTR_INSS',
    },
    inss: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'INSS',
    },
    pis_dest: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'PIS_DEST',
    },
    pis_subtr: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'PIS_SUBTR',
    },
    confins_dest: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'COFINS_DEST',
    },
    confins_subtr: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'COFINS_SUBTR',
    },
    csll_dest: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'CSLL_DEST',
    },
    valor_fcp: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'VALOR_FCP',
    },
    valor_icms_rec: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'VALOR_ICMS_REC',
    },
    valor_icms_sub: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'VALOR_ICMS_SUB',
    },
    base_icms_sub: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'BASE_ICMS_SUB',
    },
    base_fcp: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'BASE_FCP',
    },
    base_issqn: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'BASE_ISSQN',
    },
    issqn: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'ISSQN',
    },
    issqn_retido: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'ISSQN_RETIDO',
    },
    adic_financeiro: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'ADIC_FINANCEIRO',
    },
    tributos: {
        type: Sequelize.ENUM('N','S'),
        allowNull: false,
        default: 'S',
        field: 'TRIBUTOS',
    },
    data_cadastro: {
        type: Sequelize.DATE,
        allowNull: false,
        default: '0000-00-00',
        field: 'DATA_CADASTRO',
    },
    hora_cadastro: {
        type: Sequelize.TIME,
        allowNull: false,
        default: '00:00:00',
        field: 'HORA_CADASTRO',
    },
    data_inicio: {
        type: Sequelize.DATE,
        allowNull: false,
        field: 'DATA_INICIO'
    },
    hora_inicio: {
        type: Sequelize.TIME,
        allowNull: false,
        default: '00:00:00',
        field: 'HORA_INICIO',
    },
    data_termino: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'DATA_TERMINO'
    },
    hora_termino: {
        type: Sequelize.TIME,
        allowNull: true,
        field: 'HORA_TERMINO'
    },
    data_pedido: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '0000-00-00',
        field: 'DATA_PEDIDO',
    },
    data_entrega: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '0000-00-00',
        field: 'DATA_ENTREGA',
    },
    hora_pedido: {
        type: Sequelize.TIME,
        allowNull: false,
        default: '00:00:00',
        field: 'HORA_PEDIDO',
    },
    data_aprov: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '0000-00-00',
        field: 'DATA_APROV',
    },
    hora_aprov: {
        type: Sequelize.TIME,
        allowNull: false,
        default: '00:00:00',
        field: 'HORA_APROV',
    },
    previsao_entrega: {
        type: Sequelize.DATE,
        allowNull: false,
        default: '0000-00-00',
        field: 'PREVISAO_ENTREGA',
    },
    data_prazo_faturamento: {
        type: Sequelize.DATE,
        allowNull: false,
        default: '0000-00-00',
        field: 'DATA_PRAZO_FATURAMENTO',
    },
    ultima_atualizacao: {
        type: Sequelize.DATE,
        allowNull: true,
        default: Date(),
        field: 'ULTIMA_ATUALIZACAO',
    },
    data_atualizacao_integracao: {
        type: Sequelize.DATE,
        allowNull: true,
        field: 'DATA_ATUALIZACAO_INTEGRACAO',
    },
    lig_id_usuario: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'LIG_ID_USUARIO',
    },
    observacoes: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBSERVACOES',
    },
    observacoes2: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBSERVACOES2',
    },
    // Complemento do pedido (observações)
    complemento: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'COMPLEMENTO'
    },
    serie_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SERIE',
    },
    indicador_presenca: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 1,
        field: 'INDICADOR_PRESENCA',
    },
    intermediador_marketplace_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'MARKETPLACE_INTERMEDIADOR_ID',
    },
    intermediador_pagamento_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'INTERMEDIADOR_PAGAMENTO_ID',
    },
    tecnico_orcamento_os_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TECNICO_ORCAMENTO_OS_ID',
    },
    tecnico_execucao_os_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TECNICO_EXECUCAO_OS_ID',
    },
    tipo_os: {
        type: Sequelize.INTEGER,
        allowNull: true,
        fiel: 'TIPOS_OS',
    },
    caminho_fotos: {
        type: Sequelize.TEXT,
        allowNull: true,
        field: 'CAMINHO_FOTOS',
        get() {
            const value = this.getDataValue('caminho_fotos');
            return value ? JSON.parse(value) : []; // Retorna como array
        },
        set(value) {
            this.setDataValue('caminho_fotos', JSON.stringify(value)); // Salva como string JSON
        }
    }
})

module.exports = Pedido;