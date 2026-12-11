const express = require('express');
const router = express.Router();
const agendaGoogle = require('../../controllers/vendas/agenda_google');

/* Agenda > Google Agenda: retorno do OAuth (público). */

router.get('/retorno', (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'URL de retorno cadastrada no cliente OAuth da Xkey no Google Cloud (GOOGLE_AGENDA_REDIRECT_URI). Pública: a empresa e o usuário vêm no state assinado. Grava a conta Google do colaborador (acessos cifrados), sincroniza e volta à tela da agenda.' */
	agendaGoogle.retorno(req, res);
});

module.exports = router;
