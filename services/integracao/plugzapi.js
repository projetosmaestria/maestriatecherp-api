module.exports.sendText = async function (params) {

    const https = require('https');

    const data = JSON.stringify(params);

    var options = {
        host: 'api.plugzapi.com.br',
        method: 'POST',
        path: '/instances/3D79D4BEAA75E0A840DE2E5479B6AFF4/token/3D3D825E91FE7ADBE86036F0/send-text',
        headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(data),
            'client-token': 'Fa0934e31c95345f0ab65522787cacee8S'
        }
    };

    https.get(options, result => {
        let data = '';

        result.on('data', chunk => {
            data += chunk;
        });

        result.on('end', () => {
            res.send(JSON.parse(data))
        });
    }).on('error', err => {
        console.log('Error: ', err.message);
    });

}