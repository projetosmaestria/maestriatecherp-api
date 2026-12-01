const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const Departamento = database.define('departamento', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            var codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: '',
        field: 'DESCRICAO'
    },
    sincronizado: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: false,
        field: 'SINCRONIZADO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    },
    ativo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: -1,
        field: 'ATIVO',
        get: function () {
            let ativo = this.getDataValue('ativo');
            if(ativo == 0)
                return 'N';
            else
                return 'S';
        },
        set: function (value) {
            let ativo = 0;
            if(value == 'S')
                ativo = -1;
            
            this.setDataValue('ativo', ativo);
        }
    },
    cor: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'COR',
        get() {
            const decimalValue = this.getDataValue('cor');
            if (decimalValue === null) return null;
            let hexBGR = decimalValue.toString(16).toUpperCase().padStart(6, '0');
            
            let hexRGB = 
                hexBGR.substring(4, 6) +
                hexBGR.substring(2, 4) +
                hexBGR.substring(0, 2);
    
            return `#${hexRGB}`;
        },
        set(value) {
            if (value === null || value === undefined) {
                this.setDataValue('cor', null);
                return;
            }
    
            let hexValue = typeof value === 'string' 
                ? value.replace(/^#/, '').padStart(6, '0') 
                : value.toString(16).padStart(6, '0');
    
            if (/^[0-9A-Fa-f]{6}$/i.test(hexValue)) {
                let hexBGR = 
                    hexValue.substring(4, 6) +
                    hexValue.substring(2, 4) + 
                    hexValue.substring(0, 2); 
    
                this.setDataValue('cor', parseInt(hexBGR, 16));
            } else {
                this.setDataValue('cor', parseInt(value, 10));
            }
        }
    }
})

module.exports = Departamento;