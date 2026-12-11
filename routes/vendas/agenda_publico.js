const express = require('express');
const router = express.Router();
const publico = require('../../controllers/vendas/agenda_publico');

/* Página pública do link de agendamento da Agenda, SEM login (fora do verificarjwt). Só atende o front do SAX Web, com a
   chave compartilhada x-chave-front (LINK_PUBLICO_CHAVE_FRONT); limites por IP e por link. Todas as rotas são POST com
   o código do link no corpo JSON. Ver controllers/vendas/agenda_publico.js. */

router.use(publico.chaveFront, publico.limitePorIp);

router.post('/conferir', (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Link de agendamento (sem login, só o front com <code>x-chave-front</code>): 204 se o link <code>{ token }</code> vale, 404 genérico se não.' */
	publico.conferir(req, res);
});
router.post('/abrir', (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Link de agendamento: nome do colaborador, empresa, título, apresentação, tipos de reunião ativos e a janela de dias. Nada da agenda.' */
	publico.abrir(req, res);
});
router.post('/horarios', (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Link de agendamento: horários livres <code>{ token, tipo, inicio (AAAA-MM-DD) }</code> de 7 dias, já sem os compromissos, os pedidos pendentes, a antecedência e o limite por dia.' */
	publico.horarios(req, res);
});
router.post('/solicitar', (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Link de agendamento: pedido de reunião <code>{ token, tipo, inicio (AAAA-MM-DDTHH:MM), nome, email, telefone, empresa, assunto, mensagem, pagina }</code>. 409 se o horário deixou de estar livre; 422 com os campos. Avisa o colaborador no sino e manda e-mail a quem pediu.' */
	publico.solicitar(req, res);
});
router.post('/cancelamento', (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Link de agendamento: o pedido do link de cancelamento do e-mail <code>{ token, cancelar }</code> (situação, tipo, quando e se ainda pode cancelar).' */
	publico.cancelamento(req, res);
});
router.post('/cancelar', (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Link de agendamento: cancela o pedido <code>{ token, cancelar, motivo }</code> (pendente ou aceito, ainda por vir); apaga o compromisso criado e avisa o colaborador.' */
	publico.cancelar(req, res);
});

module.exports = router;
