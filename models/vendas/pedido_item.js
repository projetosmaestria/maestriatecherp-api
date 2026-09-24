const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const PedidoItem = database.define('pro_orca', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    orcamento: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ORCAMENTO',
        // get: function () {
        //     var orcamento = this.getDataValue('orcamento');
        //     return helper.verificarCodificarPk(orcamento);
        // }
    },
    sequencia: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SEQUENCIA',
    },
    produto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'PRODUTO',
    },
    grade: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'GRADE',
    },
    padronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'PADRONIZADO',
    },
    complemento: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'COMPLEMENTO',
    },
    unidade: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'UNIDADE',
    },
    item_unid: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 1,
        field: 'ITEM_UNID',
    },
    quantidade: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'QUANTIDADE',
    },
    qtd_separada: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'QTDE_SEPARADA',
    },
    qtd_faturada: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'QTDE_FATURADA',
    },
    unitario: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'UNITARIO',
    },
    desconto: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'DESCONTO',
    },
    total_liq: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'TOTAL_LIQ',
    },
    frete: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'FRETE',
    },
    peso: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        default: 0,
        field: 'PESO',
    },
    tabela_preco: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'TABELA'
    },
    regra_pis_cofins: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'REGRA_COFINS',
    }, 
    aliquota_pis: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'ALIQ_PIS',
    }, 
    incidencia_pis: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'INCIDENCIA_PIS',
    }, 
    //base_pis
    //valor_pis
    cst_pis: {
        type: Sequelize.STRING,
        allowNull: false,
        default: "99",
        field: 'CST_PIS',
    }, 
    aliquota_cofins: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'ALIQ_COFINS',
    }, 
    incidencia_cofins: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'INCIDENCIA_COFINS',
    }, 
    //base_cofins
    //valor_cofins
    cst_cofins: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '99',
        field: 'CST_COFINS',
    }, 
    aliquota_difal: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        default: 0,
        field: 'ALIQUOTA_DIFAL',
    }, 
    //base_difal
    //valor_difal
    regra_icms: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'REGRA_ICMS',
    }, 
    aliquota_icms: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'ALIQ_ICMS',
    }, 
    incidencia_icms: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'INCI_ICMS',
    }, 
    base_icms: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'BASE_ICMS',
    }, 
    valor_icms: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'VALOR_ICMS',
    }, 
    // cst_icms
    // aliquota_icms_subtracao
    // incidencia_icms_subtracao
    // aliquota_icmsst
    // incidencia_icmsst
    // margem_icmsst
    // pauta_icmsst
    // base_icmsst
    // valor_icmsst
    regra_ipi: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'REGRA_IPI',
    }, 
    // base_ipi
    // valor_ipi
    cst_ipi: {
        type: Sequelize.STRING,
        allowNull: false,
        default: "",
        field: 'CST_IPI',
    }, 
    tipo_tributo_ipi: {
        type: Sequelize.ENUM('A','V'),
        allowNull: false,
        default: 'A',
        field: 'TIPO_TRIBUT_IPI',
    }, 
    aliq_val_ipi: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'ALIQ_VAL_IPI',
    },
    subtrai_desconto_base_ipi: {
        type: Sequelize.ENUM('S', 'N'),
        allowNull: false,
        default: 0,
        field: 'SUBTRAI_DESCONTO_BASE_IPI'
    }, 
    regra_fcp: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'REGRA_FCP',
    }, 
    aliquota_fcp: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'ALIQ_FCP',
    }, 
    // base_fcp
    // valor_fcp
    // valor_recolhimento
    cst: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '090',
        field: 'CST',
    },
    difer: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 0,
        field: 'DIFER',
    },
})

module.exports = PedidoItem;