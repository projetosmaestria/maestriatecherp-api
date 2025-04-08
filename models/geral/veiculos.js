const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

const Veiculos = database.define('cad_veic', {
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
    cliente: {
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'CLIENTE'
    },
    transportadora: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'TRANSPORTADORA'
    },
    placa: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'PLACA'
    },
    uf_placa: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'UF_PLACA'
    },
    combustivel: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'COMBUSTIVEL'
    },
    marca: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'MARCA'
    },
    modelo: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'MODELO'
    },
    ano: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'ANO'
    },
    frota: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: null, 
        field: 'FROTA'
    },
    cor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'COR'
    },
    renavam: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 0,
        field: 'RENAVAN'
    },
    tipo_proprietario: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'TPPROP'
    },
    peso: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
        defaultValue: 0,
        field: 'PESO'
    },
    tara: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
        defaultValue: 0,
        field: 'TARA'
    },
    tipo_veiculo: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'TIPO_VEICULO_ID'
    },
    controle_revisao: {
        type: Sequelize.ENUM('QUILOMETROS', 'HORAS'),
        allowNull: true,
        defaultValue: 'QUILOMETROS',
        field: 'CONTROLA_MANUTENCAO'
    },
    observacoes: {
        type: Sequelize.STRING,
        allowNull: true,
        default: 'True',
        field: 'OBSERVACOES'
    },
    device_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        default: '0',
        field: 'DEVICE_ID'
    },
})

module.exports = Veiculos;