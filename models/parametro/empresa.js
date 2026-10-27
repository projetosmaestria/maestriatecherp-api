const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const UsuarioFilial = require('../vendas/usuario_filial');

const Empresa = database.define('empresas', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'FILIAL',
        get: function () {
            var codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    razao_social: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'RAZAO_SOCIAL'
    },
    nome_fantasia: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME_FANTASIA'
    },
    nome_reduz: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'NOME_REDUZ'
    },
    cnpj: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CNPJ'
    },
    inscricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'INSCRICAO'
    },
    situacao: {
        type: Sequelize.ENUM(['A', 'I']),
        allowNull: false,
        defaultValue: 'A',
        field: 'SITUACAO'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    endereco: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ENDERECO'
    },
    numero: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NUMERO'
    },
    complemento: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'COMPLEMENTO'
    },
    bairro: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'BAIRRO'
    },
    cep: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CEP'
    },
    cidade: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CIDADE'
    },
    estado: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ESTADO'
    },
    pais: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'PAIS'
    },
    telefone: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TELEFONE'
    },
    email: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'EMAIL'
    },
    indicador_presenca: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: -1,
        field: 'INDICADOR_PRESENCA'
    },
    decimal_prod_unit: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        default: 2,
        field: 'DECIMAL_PROD_UNIT'
    },
    decimal_prod_qtde: {
        type: Sequelize.DECIMAL,
        allowNull: true,
        default: 1,
        field: 'DECIMAL_PROD_QTDE'
    },
    decimal_prod_unit_compras: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 2,
        field: 'DECIMAL_PROD_UNIT_COMPRAS'
    },
    decimal_prod_qtde_compras: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 1,
        field: 'DECIMAL_PROD_QTDE_COMPRAS'
    },
    decimal_prod_unit_vendas: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 2,
        field: 'DECIMAL_PROD_UNIT_VENDAS'
    },
    decimal_prod_qtde_vendas: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        default: 1,
        field: 'DECIMAL_PROD_QTDE_VENDAS'
    },
    cobranca_frete: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: null,
        field: 'COBRANCA_FRETE'
    },
    config_recibo: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'CONFIG_RECIBO'
    },
    config_holerite: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'CONFIG_HOLERITE'
    },
    config_cabec: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'CONFIG_CABEC'
    },
    assinatura_email: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'ASSINATURA_EMAIL'
    },
    local_arq_fin: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'LOCAL_ARQ_FIN'
    },
    local_remessa_tef: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'LOCAL_REMESSA_TEF'
    },
    local_retorno_tef: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'LOCAL_RETORNO_TEF'
    },
    host_email_finan: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'HOST_EMAIL_FINAN'
    },
    usuario_email_finan: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'USUARIO_EMAIL_FINAN'
    },
    senha_email_finan: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'SENHA_EMAIL_FINAN'
    },
    correio_numero_contrato: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'CORREIO_NUMERO_CONTRATO'
    },
    correio_numero_cartao_postagem: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'CORREIO_NUMERO_CARTAO_POSTAGEM'
    },
    correio_codigo_adm: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'CORREIO_CODIGO_ADM'
    },
    correio_senha: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'CORREIO_SENHA'
    },
    correio_login: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'CORREIO_LOGIN'
    },
    ASSINATURA_EMAIL_BOLETO: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '',
        field: 'ASSINATURA_EMAIL_BOLETO'
    },
    ver_repetido: {
        type: Sequelize.STRING(1),
        allowNull: true,
        defaultValue: 'N',
        field: 'VER_REPETIDO'
    },
    id_cliente_origem: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defalt: '0',
        field: 'ID_CLIENTE_ORIGEM'
    }
})

Empresa.hasMany(UsuarioFilial, { foreignKey: "id_filial", as: "usuario_filial" });

UsuarioFilial.belongsTo(Empresa, {
    foreignKey: "id_filial"
});

// Senhas (e-mail financeiro e Correios) nunca saem nas respostas da API, inclusive em include de outros models;
// quem precisa delas lê o atributo direto da instância
Empresa.prototype.toJSON = function () {
    const dados = { ...this.get() };
    delete dados.senha_email_finan;
    delete dados.correio_senha;
    return dados;
};

module.exports = Empresa;
