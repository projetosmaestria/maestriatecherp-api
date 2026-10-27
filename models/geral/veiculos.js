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
        type: Sequelize.INTEGER,
        allowNull: false,
        field: 'MARCA'
    },
    modelo: {
        type: Sequelize.INTEGER,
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
        field: 'OBSERVACOES'
    },
    device_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: 0,
        field: 'DEVICE_ID'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_CADASTRO'
    },
    // Manutenção: atualizados pelo SAX desktop (oficina); o SAX Web só exibe
    ult_atendimento: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'ULT_ATENDIMENTO'
    },
    ult_km: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ULT_KM'
    },
    ult_revisao: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'ULT_REVISAO'
    },
    ult_km_rev: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ULT_KM_REV'
    },
    ultimo_horimetro: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
        field: 'ULTIMO_HORIMETRO'
    },
    data_ultimo_horimetro: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_ULTIMO_HORIMETRO'
    },
    // Transporte (CT-e / MDF-e). Proprietários são fornecedores (cad_forn)
    tipo_rodado: {
        type: Sequelize.STRING(2),
        allowNull: true,
        field: 'INFO_RODO_TIPO_RODADO'
    },
    tipo_carroceria: {
        type: Sequelize.STRING(2),
        allowNull: true,
        field: 'INFO_RODO_TIPO_CARROCERIA'
    },
    proprietario_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'VEICULO_PROPRIETARIO_ID'
    },
    proprietario_rntrc: {
        type: Sequelize.STRING(8),
        allowNull: true,
        field: 'VEICULO_PROPRIETARIO_RNTRC'
    },
    reboque_placa: {
        type: Sequelize.STRING(8),
        allowNull: true,
        field: 'REBOQUE_PLACA'
    },
    reboque_uf: {
        type: Sequelize.STRING(2),
        allowNull: true,
        field: 'REBOQUE_UF'
    },
    reboque_renavam: {
        type: Sequelize.STRING(20),
        allowNull: true,
        field: 'REBOQUE_RENAVAN'
    },
    reboque_tipo_carroceria: {
        type: Sequelize.STRING(2),
        allowNull: true,
        field: 'REBOQUE_TIPO_CARROCERIA'
    },
    reboque_capacidade: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
        field: 'REBOQUE_CAPACIDADE'
    },
    reboque_tara: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
        field: 'REBOQUE_TARA'
    },
    reboque_proprietario_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'REBOQUE_PROPRIETARIO_ID'
    },
    reboque_tipo_proprietario: {
        type: Sequelize.STRING(1),
        allowNull: true,
        field: 'REBOQUE_TIPO_PROPRIETARIO'
    },
    reboque_proprietario_rntrc: {
        type: Sequelize.STRING(8),
        allowNull: true,
        field: 'REBOQUE_PROPRIETARIO_RNTRC'
    },
})

module.exports = Veiculos;