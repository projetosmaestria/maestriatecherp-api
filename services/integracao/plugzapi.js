module.exports.sendText = async function (params) {

    var request = require('request');
    var options = {
        'method': 'POST',
        'url': 'https://api.plugzapi.com.br/instances/' + process.env.PLUGZAPI_INSTANCIA + '/token/' + process.env.PLUGZAPI_TOKEN + '/send-text',
        'headers': {
            'client-token': process.env.PLUGZAPI_CLIENT_TOKEN,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(params)

    };
    request(options, function (error, response) {
        if (error) throw new Error(error);
        console.log(response.body);
    });

}

module.exports.sendDocument = async function (params) {

    var request = require('request');
    var options = {
        'method': 'POST',
        'url': 'https://api.plugzapi.com.br/instances/' + process.env.PLUGZAPI_INSTANCIA + '/token/' + process.env.PLUGZAPI_TOKEN + '/send-document/pdf',
        'headers': {
            'client-token': process.env.PLUGZAPI_CLIENT_TOKEN,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(params)

    };
    request(options, function (error, response) {
        if (error) throw new Error(error);
        console.log(response.body);
    });

}