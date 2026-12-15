const WhatsappAprovacao = require('../../services/financeiro/whatsapp_aprovacao');
const fila = require('../../services/integracao/xkeychat_fila');
const TermoRetrabalho = require('../../services/ppcp/retrabalho_termo');

// POST /whatsapp/xkeychat/webhook/:chave — público (o XKEYchat não manda o token da API); o endereço antigo
// /whatsapp/helena/webhook/:chave continua valendo (fora do swagger). A chave secreta da URL identifica a empresa.
// Responde 200 na hora e processa depois:
//   MESSAGE_RECEIVED                → resposta ao termo de entrega de um retrabalho (ppcp/retrabalho_termo) ou, se não
//                                     for (ou se a confirmação de faturamento ao mesmo contato for mais recente), resposta
//                                     do fornecedor à confirmação de faturamento do app (whatsapp_aprovacao)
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
        let resultado;
        if (evento === 'MESSAGE_RECEIVED') {
            resultado = await TermoRetrabalho.processarWebhook(empresaId, corpo);
            if (resultado && resultado.passar) resultado = await WhatsappAprovacao.processarWebhook(empresaId, corpo);
        } else {
            resultado = await fila.atualizarPorWebhook(empresaId, corpo);
        }
        if (resultado && resultado.erro) console.log('Webhook MaestriaTech Chat (empresa ' + empresaId + '):', JSON.stringify(resultado));
    });
};
