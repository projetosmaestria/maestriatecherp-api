const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Prod_notas = database.define('mvto_produtos', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
    },
    chave_mvto: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CHAVE_MVTO',
    },
    item: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'ITEM',
    },
    tipo: {
        type: Sequelize.ENUM('A','B','E','F','P','PU','PP','PSD','PST','PED','R','C','Q','T','J','I','ORIGEM'),
        allowNull: false,
        default: 'A',
        field: 'TIPO',
    },
    ent_sai: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ENT_SAI',
    },
    produto_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'PRODUTO',
    },
    unidade: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'UNIDADE',
    },
    cfop: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'CFOP',
    },
    quantidade: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'QUANTIDADE',
    },
    valor_unitario: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_UNITARIO',
    },
    valor_desconto: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'VALOR_DESCONTO',
    },
    total: {
        type: Sequelize.DECIMAL,
        allowNull: false,
        field: 'TOTAL',
    },
    setor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'SETOR',
    },
    mov_saldo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'N',
        field: 'MOV_SALDO'
    },
})

module.exports = Prod_notas;