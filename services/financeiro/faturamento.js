const fetch = require("node-fetch");

module.exports.transmitir = async function (params) {
	const raw = JSON.stringify(params);
	params.token = process.env.API_TOKEN;
	const dataToSend = new URLSearchParams(params).toString();
	const url = "http://" + process.env.API_HOST + ":" + process.env.API_PORT + '/sax/transmitirNotaFiscal?' + dataToSend;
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
