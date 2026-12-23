const Sequelize = require('sequelize');
const database = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');

// Só os campos gerais e financeiros do tipo de pagamento/recebimento. A configuração de cobrança
// bancária (layouts, nosso número, integrações, certificados e credenciais) fica no SAX desktop e
// nunca é lida pela API.
const simNao = (campo, padrao = 'N') => ({
    type: Sequelize.ENUM(['S', 'N']),
    allowNull: false,
    defaultValue: padrao,
    field: campo
});
const vinculo = (campo) => ({ type: Sequelize.INTEGER, allowNull: true, field: campo });

const TipoReceb = database.define('tip_rece', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        // get: function () {
        //     var codigo = this.getDataValue('codigo');
        //     return helper.verificarCodificarPk(codigo);
        // }
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FILIAL',
        get: function () {
            var filial = this.getDataValue('filial');
            return helper.verificarCodificarPk(filial);
        }
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    tipo_juros: {
        type: Sequelize.ENUM(['C', 'S']),
        allowNull: false,
        defaultValue: 'S',
        field: 'TIPO_JUROS'
    },
    // Percentuais gravados como o desktop: 0.3333 = 0,3333% de juros ao dia; 2.0000 = 2% de multa
    juros: {
        type: Sequelize.DECIMAL(5, 4),
        allowNull: false,
        defaultValue: 0,
        field: 'JUROS'
    },
    multa: {
        type: Sequelize.DECIMAL(5, 4),
        allowNull: false,
        defaultValue: 0,
        field: 'MULTA'
    },
    dias_multa: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'DIAS_MULTA'
    },
    dinheiro: simNao('DINHEIRO'),
    cheque: simNao('CHEQUE'),
    cartao: simNao('CARTAO'),
    cobranca: simNao('COBRANCA'),
    conta: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CONTA'
    },
    conta_dinheiro: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CONTA_DINHEIRO'
    },
    conta_cartao: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CONTA_CARTAO'
    },
    acrescimo: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'ACRESCIMO'
    },
    tarifa_bancaria: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'TARIFA_BANCARIA'
    },
    movimento_conta: simNao('MOVIMENTO_CONTA', 'S'),
    usa_pag_rec_antecipado: simNao('USA_PAG_REC_ANTECIPADO'),
    considerar_apenas_dias_uteis: { ...simNao('CONSIDERAR_APENAS_DIAS_UTEIS'), allowNull: true },
    dias_para_compensacao: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'DIAS_PARA_COMPENSACAO'
    },
    tipo_dias_compensacao: {
        type: Sequelize.ENUM(['U', 'C']),
        allowNull: true,
        defaultValue: 'U',
        field: 'TIPO_DIAS_COMPENSACAO'
    },
    no_site: simNao('NO_SITE'),
    integracao_forca_vendas: simNao('INTEGRACAO_FORCA_VENDAS'),
    codigo_externo: {
        type: Sequelize.STRING(10),
        allowNull: true,
        field: 'CODIGO_EXTERNO'
    },
    // Código da forma de pagamento no XML da NF-e (tPag): 01 Dinheiro, 15 Boleto, 17 PIX...
    tipo_recebimento_xml: {
        type: Sequelize.STRING(2),
        allowNull: true,
        defaultValue: '14',
        field: 'TIPO_RECEBIMENTO'
    },
    // Lançamentos de juros, multa e desconto na baixa (nulo = não informado)
    plano_financeiro_juros_id: vinculo('PLANO_FINANCEIRO_JUROS_ID'),
    centro_custo_juros_id: vinculo('CENTRO_CUSTO_JUROS_ID'),
    tipo_pagamento_juros_id: vinculo('TIPO_PAGAMENTO_JUROS_ID'),
    conta_corrente_juros_id: vinculo('CONTA_CORRENTE_JUROS_ID'),
    plano_financeiro_multa_id: vinculo('PLANO_FINANCEIRO_MULTA_ID'),
    centro_custo_multa_id: vinculo('CENTRO_CUSTO_MULTA_ID'),
    tipo_pagamento_multa_id: vinculo('TIPO_PAGAMENTO_MULTA_ID'),
    conta_corrente_multa_id: vinculo('CONTA_CORRENTE_MULTA_ID'),
    plano_financeiro_desconto_id: vinculo('PLANO_FINANCEIRO_DESCONTO_ID'),
    centro_custo_desconto_id: vinculo('CENTRO_CUSTO_DESCONTO_ID'),
    tipo_pagamento_desconto_id: vinculo('TIPO_PAGAMENTO_DESCONTO_ID'),
    conta_corrente_desconto_id: vinculo('CONTA_CORRENTE_DESCONTO_ID'),
    // NOT NULL sem valor padrão no banco: preenchidos com '' na inclusão e fora das consultas
    instrucoes_juros: {
        type: Sequelize.TEXT,
        allowNull: false,
        field: 'INSTRUCOES_JUROS'
    },
    configuracao: {
        type: Sequelize.TEXT('long'),
        allowNull: false,
        field: 'CONFIGURACAO'
    },
    // Impressão da cobrança: A = boleto (ACBr), B/F = boleto do desktop antigo, P = matricial
    tipo_impr: {
        type: Sequelize.ENUM(['B', 'F', 'P', 'A']),
        allowNull: false,
        defaultValue: 'P',
        field: 'TIPO_IMPR'
    },
    ativo: simNao('ATIVO', 'S'),
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
}, {
    defaultScope: { attributes: { exclude: ['instrucoes_juros', 'configuracao', 'tipo_impr'] } }
})

module.exports = TipoReceb;
