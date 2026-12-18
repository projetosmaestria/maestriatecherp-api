const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Transacoes = database.define('transacoes', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
    },
    codigo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CODIGO',
    },
    filial: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'FILIAL'
    },
    nome: {
        type: Sequelize.STRING(50),
        allowNull: false,
        field: 'NOME'
    },
    natureza: {
        type: Sequelize.STRING(100),
        allowNull: false,
        field: 'NATUREZA'
    },
    tipo: {
        type: Sequelize.ENUM(['L','C','H','D','O','T','V','P']),
        allowNull: false,
        field: 'TIPO'
    },
    ent_sai: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        field: 'ENT_SAI'
    },
    referenciar: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        field: 'REFERENCIAR'
    },
    gera_financeiro: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        field: 'GERA_FINANCEIRO'
    },
    cli_for: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        field: 'CLI_FOR'
    },
    tribut: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        field: 'TRIBUT'
    },
    produtos: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        field: 'PRODUTOS'
    },
    servicos: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        field: 'SERVICOS'
    },
    gera_credito: {
        type: Sequelize.ENUM(['CREDITO','DEBITO','NAO_GERAR','CONTA_RECEBER','CONTA_PAGAR']),
        allowNull: false,
        defaultValue: 'NAO_GERAR',
        field: 'GERA_CREDITO'
    },
    estoque: {
        type: Sequelize.ENUM(['S','I','R']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ESTOQUE'
    },
    custo: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        field: 'CUSTO'
    },
    bloq_prod: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'S',
        field: 'BLOQ_PROD'
    },
    alt_ult_custo: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'S',
        field: 'ALT_ULT_CUSTO'
    },
    atual_custo: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'M',
        field: 'ATUAL_CUSTO'
    },
    comissao: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        field: 'COMISSAO'
    },
    total_nf: { 
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'A',
        field: 'TOTAL_NF'
    },
    integracao: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'P',
        field: 'INTEGRACAO'
    },
    situacao_pedio: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'P',
        field: 'SITUACAO_PEDIDO'
    },
    centro_custo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CENTRO_CUSTO'
    },
    cfop01: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CFOP01'
    },
    cfop02: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CFOP02'
    },
    cfop03: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CFOP03'
    },
    cfop04: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CFOP04'
    },
    cfop05: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CFOP05'
    },
    cfop06: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CFOP06'
    },
    cfop07: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CFOP07'
    },
    cfop08: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CFOP08'
    },
    serie1: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SERIE1'
    },
    serie2: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SERIE2'
    },
    serie3: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SERIE3'
    },
    serie4: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SERIE4'
    },
    serie5: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SERIE5'
    },
    excluir_pedido: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        field: 'EXCLUIR_PEDIDO'
    },
    term_caixa: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'N',
        field: 'TERM_CAIXA'
    },
    tipos_prod: {
        type: Sequelize.STRING(12),
        field: 'TIPOS_PROD'
    },
    mov_estoque: {
        type: Sequelize.STRING(12),
        field: 'MOV_ESTOQUE'
    },
    mov_saldo: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'N',
        field: 'MOV_SALDO'
    },
    exirgir_indic: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'EXIGIR_INDIC'
    },
    setor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SETOR'
    },
    tab_precos: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'TAB_PRECOS'
    },
    depart: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'DEPART'
    },
    trans_permuta: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'TRANS_PERMUTA'
    },
    filial_destino: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'FILIAL_DESTINO'
    },
    trans_destino: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'TRANS_DESTINO'
    },
    fornec_origem: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'FORNEC_ORIGEM'
    },
    foco: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'FOCO'
    },
    ativa: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVA'
    },
    expedicao: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'EXPEDICAO'
    },
    decimal_prod_unit: {
        type: Sequelize.BIGINT,
        allowNull: false,
        defaultValue: 0,
        field: 'DECIMAL_PROD_UNIT'
    },
    decimal_prod_qtde: {
        type: Sequelize.BIGINT,
        allowNull: false,
        defaultValue: -1,
        field: 'DECIMAL_PROD_QTDE'
    },
    considerar_origem: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'S',
        field: 'CONSIDERAR_ORIGEM'
    },
    movimentar_mmn: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'MOVIMENTAR_MMN'
    },
    exig_iss: {
        type: Sequelize.ENUM(['EX','NI','IS','EP','IM','SJ','SA']),
        allowNull: false,
        defaultValue: 'EX',
        field: 'EXIG_ISS'
    },
    verif_separ_prod: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'S',
        field: 'VERIF_SEPAR_PROD'
    },
    creditar_tributo: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'CREDITAR_TRIBUTO'
    },
    utiliza_venda_ambulante: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'UTILIZA_VENDA_AMBULANTE'
    },
    distribuicao: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'DISTRIBUICAO'
    },
    transf_impostos: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'TRANSF_IMPOSTOS'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SINCRONIZADO'
    },
    referenciar_devolucao: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'REFERENCIAR_DEVOLUCAO'
    },
    faturar_automatico: {
        type: Sequelize.CHAR(1),
        allowNull: false,
        defaultValue: 'N',
        field: 'FATURAR_AUTOMATICO'
    },
    integracao_outro_sistema: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'INTEGRACAO_OUTRO_SISTEMA'
    },
    referenciar_nfce: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'REFERENCIAR_NFCE'
    },
    controla_locacao_serie: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'CONTROLA_LOCACAO_SERIE'
    },
    custo_subtrair_cofins: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'CUSTO_SUBTRAIR_COFINS'
    },
    custo_subtrair_pis: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'CUSTO_SUBTRAIR_PIS'
    },
    custo_subtrair_icms: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'CUSTO_SUBTRAIR_ICMS'
    },
    custo_somar_icms_recolhido: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'CUSTO_SOMAR_ICMS_RECOLHIDO'
    },
    custo_somar_icms_st: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'CUSTO_SOMAR_ICMS_ST'
    },
    custo_somar_ipi: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'CUSTO_SOMAR_IPI'
    },
    custo_somar_outras_despesas: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'CUSTO_SOMAR_OUTRAS_DESPESAS'
    },
    custo_somar_frete: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'CUSTO_SOMAR_FRETE'
    },
    custo_somar_seguro: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'CUSTO_SOMAR_SEGURO'
    },
    trat_desconto_produtos: {
        type: Sequelize.ENUM(['D', 'S']),
        allowNull: false,
        defaultValue: 'D',
        field: 'TRAT_DESCONTO_PRODUTOS'
    },
    enviar_cobranca_email_faturar: {
        type: Sequelize.ENUM(['ENVIAR_AUTOMATICAMENTE','PERGUNTAR_USUARIO','NAO_ENVIAR_AUTOMATICAMENTE']),
        defaultValue: 'NAO_ENVIAR_AUTOMATICAMENTE',
        field: 'ENVIAR_COBRANCA_EMAIL_FATURAR'
    },
    comis_cortesia_prod: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'COMIS_CORTESIA_PROD'
    },
    comis_garantia_prod: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'COMIS_GARANTIA_PROD'
    },
    comis_repasse_prod: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'COMIS_REPASSE_PROD'
    },
    comis_cortesia_serv: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'COMIS_CORTESIA_SERV'
    },
    comis_garantia_serv: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'COMIS_GARANTIA_SERV'
    },
    comis_repasse_serv: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'COMIS_REPASSE_SERV'
    },
    custo_cortesia_prod: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'CUSTO_CORTESIA_PROD'
    },
    custo_garantia_prod: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'CUSTO_GARANTIA_PROD'
    },
    custo_repasse_prod: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'CUSTO_REPASSE_PROD'
    },
    custo_cortesia_serv: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'CUSTO_CORTESIA_SERV'
    },
    custo_garantia_serv: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'CUSTO_GARANTIA_SERV'
    },
    custo_repasse_serv: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'CUSTO_REPASSE_SERV'
    },
    mov_estoque_cortesia_prod: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'MOV_ESTOQUE_CORTESIA_PROD'
    },
    mov_estoque_garantia_prod: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'MOV_ESTOQUE_GARANTIA_PROD'
    },
    mov_estoque_repasse_prod: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'MOV_ESTOQUE_REPASSE_PROD'
    },
    inserir_produtos_inativos: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'INSERIR_PRODUTOS_INATIVOS'
    },
    alterar_valor_produto_devolucao: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'ALTERAR_VALOR_PRODUTO_DEVOLUCAO'
    },
    fatprodutos: {
        type: Sequelize.ENUM(['TODOS','CORTESIA','GARANTIA','CONVENCIONAL','ASSINATURA']),
        allowNull: false,
        defaultValue: 'TODOS',
        field: 'FATPRODUTOS'
    },
    reenvio_produto_edicoes: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'N',
        field: 'REENVIO_PRODUTO_EDICOES'
    },
    importacao_id: {
        type: Sequelize.INTEGER,
        field: 'IMPORTACAO_ID'
    },
    digitar_chave_nf: {
        type: Sequelize.ENUM(['N', 'S']),
        defaultValue: 'S',
        field: 'DIGITAR_CHAVE_NF'
    },
    unidade_medida_importacao: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
        field: 'UNIDADE_MEDIDA_IMPORTACAO'
    },
    class_fiscal: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
        field: 'CLASS_FISCAL'
    },
    permitir_desconto_devolucao: {
        type: Sequelize.ENUM(['N', 'S']),
        defaultValue: 'N',
        field: 'PERMITIR_DESCONTO_DEVOLUCAO'
    },
    id_relatorio_cobranca: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ID_RELATORIO_COBRANCA'
    },
    levar_obs_xml: {
        type: Sequelize.CHAR(1),
        defaultValue: 'N',
        field: 'LEVAR_OBS_XML'
    },
    // COMIS_CORTESIA, COMIS_GARANTIA e COMIS_REPASSE (sem sufixo) são colunas antigas que muitos bancos não têm:
    // as marcas de comissão são as _PROD e _SERV acima
    permiti_troca_cpf: {
        type: Sequelize.ENUM(['N', 'S']),
        defaultValue: 'N',
        field: 'PERMITI_TROCA_CPF'
    },
    comissao_direitosautorais: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'N',
        field: 'COMISSAO_DIREITOSAUTORAIS'
    },
    cst_icms_st_nota_complemento: {
        type: Sequelize.STRING(3),
        defaultValue: '0',
        field: 'CST_ICMS_ST_NOTA_COMPLEMENTO'
    },
    entrada_permuta_obrigatorio: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'ENTRADA_PERMUTA_OBRIGATORIO'
    },
    total_entrada_desconto_permuta: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'TOTAL_ENTRADA_DESCONTO_PERMUTA'
    },
    nota_de_ajuste: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'NOTA_DE_AJUSTE'
    },
    brinde_conta_corrente_vendedor: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'BRINDE_CONTA_CORRENTE_VENDEDOR'
    },
    custo_somar_difal: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'CUSTO_SOMAR_DIFAL'
    },
    manipular_outras_despesas_icms: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'MANIPULAR_OUTRAS_DESPESAS_ICMS'
    },
    perguntar_baixa_receber_faturar: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'PERGUNTAR_BAIXA_RECEBER_FATURAR'
    },
    transmite_sefaz_automaticamente: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'TRANSMITE_SEFAZ_AUTOMATICAMENTE'
    },
    imprimir_nf_automaticamente: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'IMPRIMIR_NF_AUTOMATICAMENTE'
    },
    impressora_padrao_automatico: {
        type: Sequelize.STRING(100),
        field: 'IMPRESSORA_PADRAO_AUTOMATICO'
    },
    impressora_externa: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'IMPRESSORA_EXTERNA'
    },
    nota_produtor_rural: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'NOTA_PRODUTOR_RURAL'
    },
    nota_de_ajuste_zerada: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'NOTA_DE_AJUSTE_ZERADA'
    },
    autorizacao_postagem_ao_faturar: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'AUTORIZACAO_POSTAGEM_AO_FATURAR'
    },
    gerar_cte: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'GERAR_CTE'
    },
    imprimir_servico_mensal_boleto: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'IMPRIMIR_SERVICO_MENSAL_BOLETO'
    },
    referenciar_fatura_referenciado: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'REFERENCIAR_FATURA_REFERENCIADO'
    },
    validar_regras_ipi_xml_entrada: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'VALIDAR_REGRAS_IPI_XML_ENTRADA'
    },
    validar_regras_icms_xml_entrada: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'VALIDAR_REGRAS_ICMS_XML_ENTRADA'
    },
    valida_regra_pis_cofins_xml_ent: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'VALIDA_REGRA_PIS_COFINS_XML_ENT'
    },
    validar_regras_cfop_xml_entrada: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'VALIDAR_REGRAS_CFOP_XML_ENTRADA'
    },
    recalcula_tributos_referenciado: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'RECALCULA_TRIBUTOS_REFERENCIADO'
    },
    gerar_bi: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'GERAR_BI'
    },
    perguntar_atualizar_custo_medio: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'PERGUNTAR_ATUALIZAR_CUSTO_MEDIO'
    },
    relatorio_id_pendencias_cliente: {
        type: Sequelize.INTEGER,
        field: 'RELATORIO_ID_PENDENCIAS_CLIENTE'
    },
    somar_frete_devolucao: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'SOMAR_FRETE_DEVOLUCAO'
    },
    faturar_servico_valor_recebimento: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'FATURAR_SERVICO_VALOR_RECEBIMENTO'
    },
    calculo_guia_gnre: {
        type: Sequelize.ENUM(['NENHUM','ICMS','DIFAL','ICMS_FCP']),
        defaultValue: 'ICMS',
        field: 'CALCULO_GUIA_GNRE'
    },
    faturar_engenharia_produto: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'FATURAR_ENGENHARIA_PRODUTO'
    },
    movimentar_produto_origem: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'MOVIMENTAR_PRODUTO_ORIGEM'
    },
    moviment_estoque_produto_origem: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'MOVIMENT_ESTOQUE_PRODUTO_ORIGEM'
    },
    atualizar_vencimento_parcelas: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'ATUALIZAR_VENCIMENTO_PARCELAS'
    },
    faturar_produto_valor_recebimento: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'FATURAR_PRODUTO_VALOR_RECEBIMENTO'
    },
    integra_faturamento_mercos: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'S',
        field: 'INTEGRA_FATURAMENTO_MERCOS'
    },
    id_relatorio_comprovante: {
        type: Sequelize.INTEGER,
        field: 'ID_RELATORIO_COMPROVANTE'
    },
    projeto_id: {
        type: Sequelize.INTEGER,
        field: 'PROJETO_ID'
    },
    atividade_id: {
        type: Sequelize.INTEGER,
        field: 'ATIVIDADE_ID'
    },
    custo_medio_produto_referenciar: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'CUSTO_MEDIO_PRODUTO_REFERENCIAR'
    },
    gerar_lote_montagem: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'GERAR_LOTE_MONTAGEM'
    },
    carac_credito: {
        type: Sequelize.ENUM(['N', 'E']),
        allowNull: false,
        defaultValue: 'N',
        field: 'CARAC_CREDITO'
    },
    integra_faturamento_boniifq: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'INTEGRA_FATURAMENTO_BONIFIQ'
    },
    enviar_cobranca_whatsapp_fatura: {
        type: Sequelize.ENUM(['ENVIAR_AUTOMATICAMENTE','PERGUNTAR_USUARIO','NAO_ENVIAR_AUTOMATICAMENTE']),
        defaultValue: 'NAO_ENVIAR_AUTOMATICAMENTE',
        field: 'ENVIAR_COBRANCA_WHATSAPP_FATURA'
    },
    relatorio_cobranca_whatsapp_id: {
        type: Sequelize.INTEGER,
        field: 'RELATORIO_COBRANCA_WHATSAPP_ID'
    },
    importar_xml_nfe: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'IMPORTAR_XML_NFE'
    },
    informar_natu_base_credito_sped: {
        type: Sequelize.ENUM(['S', 'N']),
        defaultValue: 'N',
        field: 'INFORMAR_NATU_BASE_CREDITO_SPED'
    },
    natureza_base_credito_sped: {
        type: Sequelize.ENUM(['03','05','06','07','13','14','15']),
        defaultValue: '13',
        field: 'NATUREZA_BASE_CREDITO_SPED'
    }
});

module.exports = Transacoes;