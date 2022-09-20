const Grupo = require('./grupo');
const Subgrupo = require('./subgrupo');

Subgrupo.belongsTo(Grupo, {
    as: 'grupo',
    foreignKey: "cod_grupo"
});

module.exports = {
    Subgrupo
};