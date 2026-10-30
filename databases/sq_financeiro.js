// Banco ${prefixo}_financeiro da empresa da requisição (ver databases/fachada.js)
module.exports = require('./fachada').criar('financeiro');
