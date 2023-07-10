const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const PermissoesGrupoUsuario = require('../vendas/permissoes_grupo_usuario');

const GrupoUsuario = database.define('grupo_usuario', {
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
        field: 'DESCRICAO'
    },
    ativo: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: -1,
        field: 'ATIVO',
        get: function () {
            let ativo = this.getDataValue('ativo');
            if (ativo == 0)
                return 'N';
            else
                return 'S';
        },
        set: function (value) {
            let ativo = 0;
            if (value == 'S')
                ativo = -1;

            this.setDataValue('ativo', ativo);
        }
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    }
})

GrupoUsuario.hasMany(PermissoesGrupoUsuario, { foreignKey: "grupo_usuario_id" });

PermissoesGrupoUsuario.belongsTo(GrupoUsuario, {
    foreignKey: "grupo_usuario_id",
    as: "grupo_usuario",
});

module.exports = GrupoUsuario;