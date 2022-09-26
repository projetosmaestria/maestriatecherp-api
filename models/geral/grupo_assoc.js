const Grupo = require('./grupo');
const Subgrupo = require('./subgrupo');

Grupo.hasMany(Subgrupo, {
    foreignKey: "cod_grupo"
});

module.exports = {
    Grupo
};