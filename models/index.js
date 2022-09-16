const Pedido = require('./pedido');
const PedidoItem = require('./pedido_item');
const PedidoStatus = require('./pedido_status');
const Grupo = require('./general/grupo');
const Subgrupo = require('./subgrupo');

Grupo.hasMany(Subgrupo, {
    foreignKey: "COD_GRUPO"
});
Subgrupo.belongsToMany(Grupo, {
    through: "SubgrupoHasGrupo",
    foreignKey: "COD_GRUPO"
});

Pedido.hasMany(PedidoItem, {
    foreignKey: "ORCAMENTO"
});
Pedido.hasMany(PedidoStatus, {
    foreignKey: "STATUS"
});
PedidoItem.belongsToMany(Pedido, {
    through: "PedidoItemHasPedido",
    foreignKey: "ORCAMENTO"
});
PedidoStatus.belongsToMany(Pedido, {
    through: "PedidoStatusHasPedido",
    foreignKey: "STATUS"
});

module.exports = {
    Pedido,
    PedidoItem,
    PedidoStatus
};