const fetch = require('node-fetch');

module.exports.destaques = async function(req, res) {
    const url = "https://loja.chavenco.com.br/index.php/rest/V1/products?searchCriteria[filterGroups][0][filters][0][field]=is_featured&searchCriteria[filterGroups][0][filters][0][value]=1&searchCriteria[filterGroups][0][filters][0][conditionType]=eq&searchCriteria[filterGroups][1][filters][0][field]=website_id&searchCriteria[filterGroups][1][filters][0][value]=2&searchCriteria[filterGroups][1][filters][0][conditionType]=eq"
    const headers = {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'Authorization': 'Bearer y4wi49pehx5rpkpkvo1u4tef6vv80pmz',
        //'Access-Control-Allow-Origin': '*',
        //"Access-Control-Allow-Headers": "Origin, X-Request-Width, Content-Type, Accept"
    }

    // let result = await fetch(url, { method: 'GET', headers: headers})
    // console.log(result)
    
    const https = require('https');

    var options = {
        host: 'loja.chavenco.com.br',
        path: '/index.php/rest/V1/products?searchCriteria[filterGroups][0][filters][0][field]=is_featured&searchCriteria[filterGroups][0][filters][0][value]=1&searchCriteria[filterGroups][0][filters][0][conditionType]=eq&searchCriteria[filterGroups][1][filters][0][field]=website_id&searchCriteria[filterGroups][1][filters][0][value]=2&searchCriteria[filterGroups][1][filters][0][conditionType]=eq/links',
        headers: {
            Authorization: 'Bearer y4wi49pehx5rpkpkvo1u4tef6vv80pmz'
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