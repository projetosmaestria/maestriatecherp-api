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

/*
 * Envio com resposta (cobrança): devolve { ok, erro } em vez de disparar sem conferir.
 * Telefone: só dígitos, com 55 na frente quando vier sem o código do país; PLUGZAPI_TEST (se preenchido) recebe tudo.
 */
function configuradoPlugzapi() {
    return !!(String(bancoEmpresa.config('PLUGZAPI_INSTANCIA') || '').trim() && String(bancoEmpresa.config('PLUGZAPI_TOKEN') || '').trim());
}

function telefonePlugzapi(numero) {
    const teste = String(bancoEmpresa.config('PLUGZAPI_TEST') || '').replace(/\D/g, '');
    if (teste) return teste;
    const d = String(numero || '').replace(/\D/g, '').replace(/^0+/, '');
    if (d.length < 10) return '';
    return d.length <= 11 ? `55${d}` : d;
}

async function chamarPlugzapi(rota, corpo) {
    if (!configuradoPlugzapi()) return { ok: false, erro: 'O envio por WhatsApp (PlugZap) não está configurado para esta empresa.' };
    const url = `https://api.plugzapi.com.br/instances/${bancoEmpresa.config('PLUGZAPI_INSTANCIA')}/token/${bancoEmpresa.config('PLUGZAPI_TOKEN')}/${rota}`;
    try {
        const resposta = await fetch(url, {
            method: 'POST',
            headers: { 'client-token': bancoEmpresa.config('PLUGZAPI_CLIENT_TOKEN') || '', 'Content-Type': 'application/json' },
            body: JSON.stringify(corpo),
            signal: AbortSignal.timeout(60000),
        });
        const texto = await resposta.text();
        if (!resposta.ok) return { ok: false, erro: `PlugZap respondeu ${resposta.status}${texto ? `: ${texto.slice(0, 200)}` : ''}` };
        return { ok: true };
    } catch (erro) {
        return { ok: false, erro: `Não foi possível falar com o PlugZap (${erro.message}).` };
    }
}

module.exports.configurado = configuradoPlugzapi;
module.exports.telefone = telefonePlugzapi;
module.exports.enviarTexto = (telefone, mensagem) => chamarPlugzapi('send-text', { phone: telefone, message: mensagem });
module.exports.enviarPdf = (telefone, pdf, nomeArquivo) => chamarPlugzapi('send-document/pdf', {
    phone: telefone, document: `data:application/pdf;base64,${Buffer.from(pdf).toString('base64')}`, fileName: nomeArquivo,
});
