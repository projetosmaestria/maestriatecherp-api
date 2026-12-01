const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');

const Planilha = database.define('tagliari_planilha', {
    codigo_municipio: { type: Sequelize.INTEGER },
    mes_emplacamentos: { type: Sequelize.STRING },
    regiao: { type: Sequelize.STRING },
    regiao_estado: { type: Sequelize.STRING },
    municipio: { type: Sequelize.STRING },
    fabricante: { type: Sequelize.STRING },
    produto: { type: Sequelize.STRING },
    familia_produtos: { type: Sequelize.STRING },
    tipo_veiculo: { type: Sequelize.STRING },
    chassi: { type: Sequelize.STRING, primaryKey: true },
    placa: { type: Sequelize.STRING },
    quant: { type: Sequelize.INTEGER },
    distribuidores: { type: Sequelize.STRING },
    marca_modelo: { type: Sequelize.STRING },
    documento: { type: Sequelize.STRING },
    proprietario: { type: Sequelize.STRING },
    motivo_vendas_perdidas: { type: Sequelize.STRING },
    observacoes: { type: Sequelize.STRING },
    atividade_economica: { type: Sequelize.STRING },
    endereco: { type: Sequelize.STRING },
    bairro: { type: Sequelize.STRING },
    cidade: { type: Sequelize.STRING },
    estado: { type: Sequelize.STRING },
    situacao: { type: Sequelize.INTEGER },
    subgrupo_id: { type: Sequelize.INTEGER },
    subregiao_id: { type: Sequelize.INTEGER },
    cep: {
        type: Sequelize.STRING,
        set(value) {
            if (value.length == 8)
                value = value.substring(0,5) + '-' + value.substring(5)
            
            this.setDataValue('cep', value);
        }
    },
    cel_1: { type: Sequelize.STRING },
    cel_2: { type: Sequelize.STRING },
    cel_3: { type: Sequelize.STRING },
    email_1: { type: Sequelize.STRING },
    email_2: { type: Sequelize.STRING },
    tel_1: { type: Sequelize.STRING },
    tel_2: { type: Sequelize.STRING },
    tel_3: { type: Sequelize.STRING },
    tel_4: { type: Sequelize.STRING },
    tel_5: { type: Sequelize.STRING },
});

module.exports = Planilha;