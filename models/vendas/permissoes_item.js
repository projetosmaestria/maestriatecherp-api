const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

const PermissoesItem = database.define('permissoes_item', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        get: function () {
            var id = this.getDataValue('id');
            return helper.verificarCodificarPk(id);
        }
    },
    modulo_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    nome: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    opcao: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    tipo: {
        type: Sequelize.ENUM('menu','funcao','acao','outro'),
        default: 'outro',
        allowNull: false,
    },
    controlador_frontend: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    metodo_frontend: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    icone: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    url_requisicao: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    metodo_requisicao: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    item_pai_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ITEM_PAI_ID',
    },
    item_idx: {
        type: Sequelize.STRING,
        allowNull: true,
        field: 'ITEM_IDX',
    },
    created_at: {
        type: Sequelize.DATE,
        allowNull: true,
    },
    updated_at: {
        type: Sequelize.DATE,
        allowNull: true,
    },
})

// Auto-referência para hierarquia pai-filho
PermissoesItem.hasMany(PermissoesItem, { foreignKey: 'ITEM_PAI_ID', as: 'filhos' });
PermissoesItem.belongsTo(PermissoesItem, { foreignKey: 'ITEM_PAI_ID', as: 'pai' });

module.exports = PermissoesItem;
