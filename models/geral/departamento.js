const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const Hashids = require("hashids/cjs");

const Departamento = database.define('departamento', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID',
        get: function () {
            var codigo = this.getDataValue('codigo');
            var hashids = new Hashids(process.env.SECRET, 30);
            return hashids.encode(codigo);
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
        type: Sequelize.DATE,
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
                return 'S';
            else
                return 'N';
        },
        set: function (value) {
            let ativo = 0;
            if(value == 'N')
                ativo = -1;
            
            this.setDataValue('ativo', ativo);
        }
    }
})

module.exports = Departamento;