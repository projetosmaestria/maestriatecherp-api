const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const Movinterno = database.define('movinterno', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            const codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    data_mov: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        defaultValue: '0000-00-00',
        field: 'DATA_MOV'
    },
    requerente: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'REQUERENTE'
    },
    data_efetuacao: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        defaultValue: '0000-00-00',
        field: 'DATA_EFETUACAO'
    },
    responsavel: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'RESPONSAVEL'
    },
    centro_custo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'CENTRO_CUSTO'
    },
    origem: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ORIGEM'
    },
    destino: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'DESTINO'
    },
    historico: {
        type: Sequelize.STRING(1000),
        allowNull: true,
        field: 'HISTORICO'
    },
    situacao: {
        type: Sequelize.ENUM('A', 'C', 'E', 'X', 'R'),
        allowNull: false,
        defaultValue: 'A',
        field: 'SITUACAO'
    },
    tipo_mov: {
        type: Sequelize.ENUM('Q', 'T'),
        allowNull: false,
        defaultValue: 'Q',
        field: 'TIPO_MOV'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'SINCRONIZADO'
    },
    pedido_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'PEDIDO_ID'
    },
    producao_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'PRODUCAO_ID'
    },
    data_aguardando: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        defaultValue: '0000-00-00',
        field: 'DATA_AGUARDANDO'
    }
}, {
    tableName: 'movinterno',
    timestamps: false,
    freezeTableName: true
});

const ProdMovint = require('./prod_movint');

Movinterno.hasMany(ProdMovint, { foreignKey: 'codigo', as: 'itens' });
ProdMovint.belongsTo(Movinterno, { foreignKey: 'codigo', as: 'movimento' });

module.exports = Movinterno;
