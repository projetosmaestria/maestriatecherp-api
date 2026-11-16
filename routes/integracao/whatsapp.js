const express = require('express');
const router = express.Router();
const controller = require('../../controllers/integracao/xkeychat_webhook');

/* POST Webhook do XKEYchat (WhatsApp oficial; plataforma FlwChat) — sem verificarjwt: a chave secreta da URL identifica a empresa.
   O endereço exibido nas telas é /whatsapp/xkeychat/webhook/:chave; o antigo (/whatsapp/helena/...) continua valendo
   para quem já o cadastrou. */
router.post('/xkeychat/webhook/:chave', (req, res) => {
    /* #swagger.tags = ['Integração'] */
    /* #swagger.description = `Webhook público do XKEYchat. Assine os eventos MESSAGE_RECEIVED, MESSAGE_UPDATED e MESSAGE_SENT com a URL exibida em Parâmetros &gt; Integrações &gt; XKEYchat. Responde 200 na hora; MESSAGE_RECEIVED: a resposta "sim" do fornecedor aprova os títulos do faturamento de entrada lançado pelo aplicativo (docs/faturamento_app_whatsapp.md); MESSAGE_UPDATED/MESSAGE_SENT: situação das mensagens enviadas pela fila (docs/xkeychat/README.md).` */
    controller.webhook(req, res);
});
router.post('/helena/webhook/:chave', (req, res) => {
    // Endereço antigo do webhook do XKEYchat (mesmo comportamento de /whatsapp/xkeychat/webhook/:chave), fora da documentação
    /* #swagger.ignore = true */
    controller.webhook(req, res);
});

module.exports = router;
