const bancoEmpresa = require('../../utils/banco_empresa');
module.exports.sendText = async function (params) {

    var request = require('request');
    var options = {
        'method': 'POST',
        'url': 'https://api.plugzapi.com.br/instances/' + bancoEmpresa.config('PLUGZAPI_INSTANCIA') + '/token/' + bancoEmpresa.config('PLUGZAPI_TOKEN') + '/send-text',
        'headers': {
            'client-token': bancoEmpresa.config('PLUGZAPI_CLIENT_TOKEN'),
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(params)

    };
    request(options, function (error, response) {
        if (error) throw new Error(error);
    });

}

module.exports.sendDocument = async function (params) {

    var request = require('request');
    var options = {
        'method': 'POST',
        'url': 'https://api.plugzapi.com.br/instances/' + bancoEmpresa.config('PLUGZAPI_INSTANCIA') + '/token/' + bancoEmpresa.config('PLUGZAPI_TOKEN') + '/send-document/pdf',
        'headers': {
            'client-token': bancoEmpresa.config('PLUGZAPI_CLIENT_TOKEN'),
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(params)

    };
    request(options, function (error, response) {
        if (error) throw new Error(error);
    });

}