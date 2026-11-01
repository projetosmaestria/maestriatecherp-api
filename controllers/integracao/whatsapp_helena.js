const WhatsappAprovacao = require('../../services/financeiro/whatsapp_aprovacao');

// POST /whatsapp/helena/webhook/:chave — público (o XKEYchat não manda o token da API); também /whatsapp/xkeychat/webhook/:chave.
// A chave secreta da URL identifica a empresa. Responde 200 na hora e processa depois.
module.exports.webhook = async function (req, res) {
    let empresaId = null;
    try {
        empresaId = await WhatsappAprovacao.empresaDaChave(req.params.chave);
    } catch (erro) {
        console.error('Webhook XKEYchat: erro ao localizar a chave', erro.message);
        return res.status(500).json({ message: 'Erro ao processar o webhook.' });
    }
    if (!empresaId) return res.status(404).json({ message: 'Webhook não encontrado.' });

    res.status(200).json({ recebido: true });

    const corpo = req.body || {};
    setImmediate(async () => {
        const resultado = await WhatsappAprovacao.processarWebhook(empresaId, corpo);
        if (resultado && (resultado.erro || resultado.status)) {
            console.log('Webhook XKEYchat (empresa ' + empresaId + '):', JSON.stringify(resultado));
        }
    });
};
