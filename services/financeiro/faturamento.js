const fetch = require("node-fetch");
const bancoEmpresa = require('../../utils/banco_empresa');

module.exports.transmitir = async function (params) {
	const raw = JSON.stringify(params);
	params.token = bancoEmpresa.config('API_TOKEN');
	const dataToSend = new URLSearchParams(params).toString();
	const url = "http://" + bancoEmpresa.config('API_HOST') + ":" + bancoEmpresa.config('API_PORT') + '/sax/transmitirNotaFiscal?' + dataToSend;
	console.log(params);
	try {
		const response = await fetch(url, {
			method: 'POST',
			headers: {
				'Accept': 'application/json',
				'Content-Type': 'application/json',
				'Access-Control-Allow-Origin': '*',
				'Access-Control-Allow-Headers': "Origin, X-Request-Width, Content-Type, Accept",
			},
			body: raw
		});

		//if (!response.ok) {
			//throw new Error(`HTTP error! status: ${response.status}`);
		//}

		const responseData = await response.json();

		console.log(responseData)
		return responseData;
	} catch (error) {
		console.error('Error during POST request:', error);
	}
}
