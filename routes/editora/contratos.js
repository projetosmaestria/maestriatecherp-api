const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const c = require('../../controllers/editora/contratos');

/* Editora > Vendas > Contrato (assinaturas). Consulta com 017.01 (em aberto) e 019.01 (finalizados). */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Contratos com as edições enviadas e a enviar, a vigência e o valor vencido. Filtros: texto, avancado, data_tipo (cadastro, inicio_vigencia ou fim_vigencia), data_inicio, data_fim, situacao, status, cliente, empresa, periodico, colunas, ordem, offset, limit, somente_total=1.' */
	c.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos.' */
	c.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Contrato com as edições (envio e reenvio), assinaturas, outros itens, parcelas e notas.' */
	c.read(req, res);
});
router.post('/:id/autorizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Autoriza o pedido de faturamento: o contrato em aberto com parcelas passa a aprovado. Exige 017.11.' */
	c.autorizar(req, res);
});
router.get('/:id/edicoes/:periodico', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Edições da assinatura e as que podem entrar. Exige 017.63.' */
	c.edicoes(req, res);
});
router.put('/:id/edicoes/:periodico', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Troca as edições da assinatura. A quantidade contratada é mantida e a edição enviada não sai. Exige 017.63.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { edicoes: [101, 102] } } */
	c.trocarEdicoes(req, res);
});
router.get('/:id/faturar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Dados da janela de faturar o contrato (transacao opcional). Exige 019.16.' */
	c.previaFaturar(req, res);
});
router.post('/:id/faturar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Fatura o contrato inteiro ou parte dele, com o mesmo corpo de POST /pedidos_venda/:id/faturar. Exige 019.16.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { transacao: 1, serie: 1, itens: [{ tipo: 'P', sequencia: 1, quantidade: 1 }] } } */
	c.faturar(req, res);
});
router.get('/:id/edicao/:sequencia/enviar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Dados da janela de envio de uma edição. Recusa (409) a edição já enviada. Exige 019.16.' */
	c.previaEnviar(req, res);
});
router.post('/:id/edicao/:sequencia/enviar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Emite a nota de envio só com a edição. Exige 019.16.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { transacao: 1, serie: 1, itens: [{ tipo: 'P', sequencia: 1, quantidade: 1 }] } } */
	c.enviar(req, res);
});
router.get('/:id/edicao/:sequencia/reenviar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Dados da janela de reenvio: só transações marcadas para reenvio de edições. Exige 019.16.' */
	c.previaReenviar(req, res);
});
router.post('/:id/edicao/:sequencia/reenviar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Contratos']
	   #swagger.description = 'Emite nova nota da edição já enviada, com o motivo; o contrato não muda. Exige 019.16.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { transacao: 1, serie: 1, itens: [{ tipo: 'P', sequencia: 1, quantidade: 1 }], motivo: 'Extraviada no transporte' } } */
	c.reenviar(req, res);
});

module.exports = router;
