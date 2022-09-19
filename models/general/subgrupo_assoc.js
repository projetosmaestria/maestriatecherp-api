const Grupo = require('./grupo');
const Subgrupo = require('./subgrupo');

Subgrupo.belongsToMany(Grupo, {
    through: "SubgrupoHasGrupo",
    foreignKey: "COD_GRUPO"
});

module.exports = {
    Subgrupo
};