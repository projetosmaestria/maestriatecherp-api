const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const agenda = require('../../controllers/vendas/agenda');

/* Venda e Faturamento > Utilitários > Agenda (permissões 578 - Agenda - Vendas > Utilitários). */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'O próprio colaborador, colaboradores ativos e departamentos (só com 578.05), os tipos de &quot;relativo a&quot; e o que o usuário pode (novo 578.02, alterar 578.03, excluir 578.04, outros 578.05). Exige 578.01.' */
	agenda.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Compromissos (principal.agenda) que cruzam o período inicio..fim (AAAA-MM-DD, fim exclusivo, até 92 dias) dos colaboradores
	   (lista separada por vírgula) ou dos departamentos pedidos. Sem 578.05 só os do próprio usuário. Exige 578.01.' */
	agenda.index(req, res);
});
router.get('/leads', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Busca de lead (crm_lead) por código ou descrição (texto). Exige 578.01.' */
	agenda.leads(req, res);
});
router.get('/relativos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Busca do &quot;relativo a&quot;: tipo CAMPANHA (campanhas ativas), OPORTUNIDADE (em andamento) ou PRODUTO (ativos), por código ou texto. Exige 578.01.' */
	agenda.relativos(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'O compromisso (pelo código de qualquer cópia) com o responsável, os envolvidos, o lead, o &quot;relativo a&quot; e o lembrete. Exige 578.01 (e 578.05 para compromisso de que o usuário não participa).' */
	agenda.detalhe(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Novo compromisso: assunto, local, descricao, inicio e fim (AAAA-MM-DDTHH:MM), responsavel, envolvidos (códigos), lead,
	   relativo (CAMPANHA|OPORTUNIDADE|PRODUTO) e relativo_id, cor (#rrggbb), lembrete, minutos_lembrete e texto_lembrete. Grava uma cópia para cada envolvido. Exige 578.02.' */
	agenda.novo(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Altera o compromisso e as cópias dos envolvidos (inclui as dos novos e apaga as dos removidos). Mesmo corpo do POST. Exige 578.03.' */
	agenda.alterar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Exclui o compromisso com as cópias dos envolvidos. Exige 578.04.' */
	agenda.excluir(req, res);
});

module.exports = router;
