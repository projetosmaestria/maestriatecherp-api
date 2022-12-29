const Hashids = require("hashids/cjs");

function verificarCodificarPk(codigo) {
    if (process.env.COD_HASHED == 1) {
        var hashids = new Hashids(process.env.SECRET, 30);
        var codigo_encoded = hashids.encode(codigo);

        if (codigo_encoded == "") {
            return codigo;
        } else {
            return codigo_encoded;
        }
    }
    return codigo;
}

function verificarDecodificarPk(codigo) {
    if (process.env.COD_HASHED == 1) {
        var hashids = new Hashids(process.env.SECRET, 30);
        var codigo_decoded = hashids.decode(codigo.replace(' ',''));

        if (codigo_decoded == "") {
            return codigo;
        } else {
            return codigo_decoded;
        }
    }
    return codigo;
}

module.exports = {
    verificarCodificarPk,
    verificarDecodificarPk
}