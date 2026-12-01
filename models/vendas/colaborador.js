const Sequelize = require('sequelize');
//const Permissoes = require('./permissoes')
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const Colaborador = database.define('cad_vend', {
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
    tipo: {
        type: Sequelize.CHAR,
        allowNull: false,
        default: 'V',
        field: 'TIPO'
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'NOME'
    },
    apelido: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'APELIDO'
    },
    data_nasc: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_NASC'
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
        allowNull: false,
        field: 'COMPLEMENTO'
    },
    bairro: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'BAIRRO'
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
    cep: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CEP'
    },
    telefone: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'TELEFONE'
    },
    celular: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CELULAR'
    },
    email: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'EMAIL'
    },
    cpf: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CPF'
    },
    rg: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'RG'
    },
    cod_cidade_ibge: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: 0,
        field: 'COD_CIDADE_IBGE'
    },
    cod_pais_ibge: {
        type: Sequelize.STRING,
        allowNull: false,
        default: '1058',
        field: 'COD_PAIS_IBGE'
    },
    senha: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'SENHA'
    },
    ativo: {
        type: Sequelize.CHAR,
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    acesso: {
        type: Sequelize.CHAR,
        allowNull: false,
        defaultValue: 'N',
        field: 'ACESSO'
    },
    supervisor: {
        type: Sequelize.CHAR,
        allowNull: false,
        defaultValue: 'N',
        field: 'SUPERVISOR'
    },
    // Bloqueado no cadastro (S/N): não entra no SAX Web nem no aplicativo, e a sessão aberta deixa de valer
    bloqueado: {
        type: Sequelize.CHAR,
        allowNull: true,
        defaultValue: 'N',
        field: 'BLOQUEADO'
    },
    comissionado: {
        type: Sequelize.CHAR,
        allowNull: false,
        defaultValue: 'S',
        field: 'COMISSIONADO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    data_ativacao: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_ATIVACAO'
    },
    idioma_sistema: {
        type: Sequelize.ENUM(['PORTUGUES_BRASIL','ESPANHOL_CASTELHANO']),
        allowNull: true,
        default: 'PORTUGUES_BRASIL',
        field: 'IDIOMA_SISTEMA'
    },
    centro_custo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'DEPART'
    },
    setor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        default: 0,
        field: 'SETOR'
    },
    tipo_pedido: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TIPO_PEDIDO'
    },
    grupo_usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'GRUPO_USUARIO_ID'
    },
    departamento_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'DEPARTAMENTO_ID'
    },
    pag_inicial: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'PAG_INICIAL'
    },
    pag_unica: {
        type: Sequelize.TINYINT,
        allowNull: true,
        defaultValue: 0,
        field: 'PAG_UNICA'
    },
    observacoes: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'OBSERVACOES'
    },
    foto_perfil: {
        type: Sequelize.TEXT('long'),
        allownull: true,
        field: 'FOTO_PERFIL'
    }
})

// A senha (hash) nunca sai nas respostas da API, inclusive quando o colaborador vem em include de outro model;
// o login e a troca de senha leem o atributo direto da instância e não passam por aqui
Colaborador.prototype.toJSON = function () {
    const dados = { ...this.get() };
    delete dados.senha;
    return dados;
};

// Colaborador.hasMany(Permissoes, { foreignKey: "colaborador" });

// Permissoes.belongsTo(Colaborador, {
//     foreignKey: "colaborador",
//     as: "permissoes",
// });

module.exports = Colaborador;