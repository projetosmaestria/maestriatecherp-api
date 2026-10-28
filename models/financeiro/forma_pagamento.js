const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const TipoReceb = require('./tipo_recebimento');
const TiporecFpgto = require('./tiporec_fpgto');
const Cliente = require('../geral/cliente');
const ClienteFormaPagamento = require('../geral/cliente_formas_pagamento');

const FormaPgto = database.define('cad_fpgt', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            var codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    desconto: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'DESCONTO'
    },
    acrescimo: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'ACRESCIMO'
    },
    desc_maximo: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'DESC_MAXIMO'
    },
    num_parcelas: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'NUM_PARCELAS'
    },
    intervalo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'INTERVALO'
    },
    dias_entrada: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'DIAS_ENTRADA'
    },
    prazo_medio: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'PRAZO_MEDIO'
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
    // Disponível para o site/e-commerce (o mesmo uso de SITE em tipos de pedido e tabelas de preço)
    site: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: true,
        defaultValue: 'N',
        field: 'SITE'
    },
    // Já enviada ao site pelas ações do SAX desktop (004.06 / 004.07); só leitura no SAX Web
    no_site: {
        type: Sequelize.ENUM(['N', 'S']),
        allowNull: false,
        defaultValue: 'N',
        field: 'NO_SITE'
    },
    codigo_externo: {
        type: Sequelize.STRING(10),
        allowNull: true,
        field: 'CODIGO_EXTERNO'
    }
});

TipoReceb.belongsToMany(FormaPgto, { through: { model: TiporecFpgto }, as: 'forma_pagamento', foreignKey: "tipo_rec" });
FormaPgto.belongsToMany(TipoReceb, { through: { model: TiporecFpgto }, as: 'tipo_recebimento', foreignKey: "forma_pgto" });

Cliente.belongsToMany(FormaPgto, { through: { model: ClienteFormaPagamento }, as: 'forma_pagamento', foreignKey: "cliente_id" });
FormaPgto.belongsToMany(Cliente, { through: { model: ClienteFormaPagamento }, as: 'cliente', foreignKey: "forma_pagamento_id" });

module.exports = FormaPgto;