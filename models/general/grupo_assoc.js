const Grupo = require('./grupo');
const Subgrupo = require('./subgrupo');

Grupo.hasMany(Subgrupo, {
    foreignKey: "COD_GRUPO"
});

module.exports = {
    Grupo
};