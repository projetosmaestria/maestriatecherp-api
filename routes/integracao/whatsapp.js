const express = require('express');
const router = express.Router();
const controller = require('../../controllers/integracao/whatsapp_helena');

/* POST Webhook do XKEYchat (WhatsApp oficial; plataforma FlwChat) — sem verificarjwt: a chave secreta da URL identifica a empresa.
   O endereço exibido nas telas é /whatsapp/xkeychat/webhook/:chave; o antigo (/whatsapp/helena/...) continua valendo
   para quem já o cadastrou. */
router.post('/xkeychat/webhook/:chave', (req, res) => {
    /* #swagger.tags = ['Integração'] */
    /* #swagger.description = `Webhook público do XKEYchat. Assine o evento MESSAGE_RECEIVED com a URL exibida em Parâmetros &gt; Empresas &gt; Parâmetros Aplicativo. Responde 200 na hora; a resposta "sim" do fornecedor aprova os títulos do faturamento de entrada lançado pelo aplicativo. Ver docs/faturamento_app_whatsapp.md.` */
    controller.webhook(req, res);
});
router.post('/helena/webhook/:chave', (req, res) => {
    /* #swagger.tags = ['Integração'] */
    /* #swagger.description = `Endereço antigo do webhook do XKEYchat (mesmo comportamento de /whatsapp/xkeychat/webhook/:chave).` */
    controller.webhook(req, res);
});

module.exports = router;
