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
router.get('/google', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Google Agenda do próprio usuário: integração ativada na Loja (ativa), base com as tabelas (estrutura), .env configurado (configurada) e a conta conectada (e-mail, situação C conectada / E conectar de novo, última sincronização, erro). Exige 578.01.' */
	agenda.googleSituacao(req, res);
});

router.post('/google/conectar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Começa a ligação com o Google Agenda: devolve a url para o usuário autorizar no Google (retorno: endereço da tela para voltar). 409 sem a integração ativada; 503 sem a configuração no .env. Exige 578.01.' */
	agenda.googleConectar(req, res);
});

router.post('/google/sincronizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Sincroniza agora a agenda do usuário com o Google (de 30 dias atrás a 180 dias à frente): inclui, altera e exclui no Google os eventos criados pelo SAX. Exige 578.01.' */
	agenda.googleSincronizar(req, res);
});

router.delete('/google', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Desconecta o Google Agenda do usuário: revoga a autorização e apaga os acessos; com apagar=S apaga também do Google os eventos criados pelo SAX. Exige 578.01.' */
	agenda.googleDesconectar(req, res);
});

router.get('/link', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Link de agendamento do próprio usuário: configuração (tipos de reunião, horários livres, antecedência, dias à frente, intervalo, limite por dia), código do link e pedidos pendentes. Sem link, a configuração sugerida (existe: false). Exige 578.01 e 578.06.' */
	agenda.linkConfiguracao(req, res);
});
router.put('/link', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Grava o link de agendamento do próprio usuário: ativo, titulo, apresentacao, antecedencia_min, dias_janela, intervalo_min, limite_dia,
	   horarios [{ dia 0-6, inicio, fim }] e tipos [{ id, titulo, descricao, duracao, local, confirmar_automatico, ativo }]. 422 com todos os problemas. Exige 578.06.' */
	agenda.linkGravar(req, res);
});
router.post('/link/novo_codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Gera um código novo para o link de agendamento (o endereço anterior deixa de funcionar). Exige 578.06.' */
	agenda.linkNovoCodigo(req, res);
});
router.get('/solicitacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Pedidos de reunião feitos pelo link do próprio usuário: situacao P (padrão), A, R, C ou todas; inicio e fim (AAAA-MM-DD) opcionais. Exige 578.06.' */
	agenda.solicitacoes(req, res);
});
router.post('/solicitacoes/:id/aceitar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Aceita o pedido pendente: cria o compromisso na agenda do usuário (com o lead do mesmo e-mail) e manda a confirmação com o convite (.ics). 409 se já respondido ou se o horário passou. Exige 578.06.' */
	agenda.aceitar(req, res);
});
router.post('/solicitacoes/:id/recusar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Agenda']
	   #swagger.description = 'Recusa o pedido pendente { motivo } e avisa quem pediu por e-mail. Exige 578.06.' */
	agenda.recusar(req, res);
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
