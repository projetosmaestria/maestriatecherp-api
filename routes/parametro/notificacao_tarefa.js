var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var notificacao = require("../../controllers/parametro/notificacao_tarefa");

/* Parâmetros e Configurações > Notificação de tarefas (as rotas fixas vêm antes de /:id) */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Notificação de tarefas']
	   #swagger.description = 'Modelos do e-mail de notificação dos lotes de tarefas, em ordem de descrição. <b>texto</b>: parte da descrição ou o código. Exige 412.01.' */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Parte da descrição ou o código.' } */
	notificacao.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Notificação de tarefas']
	   #swagger.description = 'Tags (por grupo), formatos e o texto sugerido para um modelo novo. Exige 412.01.' */
	notificacao.opcoes(req, res);
});
router.post('/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Notificação de tarefas']
	   #swagger.description = 'Texto com as tags trocadas por dados de exemplo, sem gravar. Exige 412.01.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { forma: 'H', texto: 'Olá, »D02[000].' } } */
	notificacao.previa(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Notificação de tarefas']
	   #swagger.description = 'Modelo com o texto. Exige 412.01.' */
	notificacao.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Notificação de tarefas']
	   #swagger.description = 'Inclui um modelo: descrição (até 100 caracteres), forma (H = HTML, M = texto) e texto. Exige 412.01.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Novo lote de tarefas', forma: 'H', texto: '<p>Olá, »D02[000].</p>' } } */
	notificacao.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Notificação de tarefas']
	   #swagger.description = 'Altera o modelo. Exige 412.01.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Novo lote de tarefas', forma: 'H', texto: '<p>Olá, »D02[000].</p>' } } */
	notificacao.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Notificação de tarefas']
	   #swagger.description = 'Exclui o modelo. Exige 412.01.' */
	notificacao.delete(req, res);
});

module.exports = router;
