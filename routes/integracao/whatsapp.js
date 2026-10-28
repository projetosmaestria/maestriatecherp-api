const express = require('express');
const router = express.Router();
const controller = require('../../controllers/integracao/whatsapp_helena');

/* POST Webhook do Helena (FlwChat) — sem verificarjwt: a chave secreta da URL identifica a empresa */
router.post('/helena/webhook/:chave', (req, res) => {
    /* #swagger.tags = ['Integração'] */
    /* #swagger.description = `Webhook público do Helena (FlwChat). Assine o evento MESSAGE_RECEIVED com a URL exibida em Parâmetros &gt; Empresas &gt; Parâmetros Aplicativo. Responde 200 na hora; a resposta "sim" do fornecedor aprova os títulos do faturamento de entrada lançado pelo aplicativo. Ver docs/faturamento_app_whatsapp.md.` */
    controller.webhook(req, res);
});

module.exports = router;
