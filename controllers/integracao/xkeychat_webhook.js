const WhatsappAprovacao = require('../../services/financeiro/whatsapp_aprovacao');
const fila = require('../../services/integracao/xkeychat_fila');

// POST /whatsapp/xkeychat/webhook/:chave — público (o XKEYchat não manda o token da API); o endereço antigo
// /whatsapp/helena/webhook/:chave continua valendo (fora do swagger). A chave secreta da URL identifica a empresa.
// Responde 200 na hora e processa depois:
//   MESSAGE_RECEIVED                → resposta do fornecedor à confirmação de faturamento do app (whatsapp_aprovacao)
//   MESSAGE_UPDATED / MESSAGE_SENT  → situação das mensagens enviadas pela fila (enviada, entregue, lida, falhou)
module.exports.webhook = async function (req, res) {
    let empresaId = null;
    try {
        empresaId = await WhatsappAprovacao.empresaDaChave(req.params.chave);
    } catch (erro) {
        console.error('Webhook MaestriaTech Chat: erro ao localizar a chave', erro.message);
        return res.status(500).json({ message: 'Erro ao processar o webhook.' });
    }
    if (!empresaId) return res.status(404).json({ message: 'Webhook não encontrado.' });

    res.status(200).json({ recebido: true });

    const corpo = req.body || {};
    const evento = String(corpo.eventType || corpo.event || '').toUpperCase();
    setImmediate(async () => {
        const resultado = evento === 'MESSAGE_RECEIVED'
            ? await WhatsappAprovacao.processarWebhook(empresaId, corpo)
            : await fila.atualizarPorWebhook(empresaId, corpo);
        if (resultado && resultado.erro) console.log('Webhook MaestriaTech Chat (empresa ' + empresaId + '):', JSON.stringify(resultado));
    });
};
