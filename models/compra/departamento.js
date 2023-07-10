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
    }
})

module.exports = Departamento;