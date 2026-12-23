const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const cheque = require('../../controllers/financeiro/cheque_emitido');

/*
 * Financeiro > Pagamentos > Cheques emitidos (permissão 117). As rotas fixas vêm antes de /:id.
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = `Cheques emitidos (financeiro.che_emit) das contas liberadas ao usuário, com o resumo por situação.<br><br>
	   <b>Filtros:</b> situacoes (A,B,C,D,R,S; padrão A), texto (número, fornecedor, CNPJ ou cliente; número também no valor e no código),
	   historico, conta, alinea, vencimento_inicial/final, emissao_inicial/final, valor_inicial/final, avancado (JSON do filtro avançado),
	   colunas, ordem, offset, limit, somente_total=1, sem_resumo=1.<br><br>Exige a permissão 117.01 (403).` */
	cheque.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Catálogo do filtro avançado (campos, operadores, opções, filtros prontos), situações e alíneas.' */
	cheque.filtros(req, res);
});

router.get('/contas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Contas ativas liberadas ao usuário (texto, limit, offset). Com caixa=1 inclui as contas caixa (destino do desconto). Exige 117.01.' */
	cheque.contas(req, res);
});

router.get('/folhas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Folhas em branco (abertas, sem valor e sem lançamento) do talão da conta (conta, texto). Exige 117.01.' */
	cheque.folhas(req, res);
});

router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Linhas do relatório com os filtros da listagem (até 5000); detalhado=1 traz os títulos pagos/recebidos com cada cheque. Exige 117.05.' */
	cheque.relatorio(req, res);
});

router.post('/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Cancela os cheques { codigos: &quot;1,2&quot; } (tudo ou nada): exclui o lançamento de conta dos que têm valor. Exige 117.07.' */
	cheque.cancelar(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Cheque com o lançamento de conta, a origem, o que a situação permite (acoes) e os campos alteráveis. Exige 117.01.' */
	cheque.read(req, res);
});

router.get('/:id/impressao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = `Cheque pronto para imprimir: linhas na posição do texto configurado na conta movimento, espaçamento (6 ou 8 linhas por polegada), condensado e negrito, com avisos
	   do que não coube. Conta sem configuração: 409 com <code>sem_configuracao</code>. Exige 117.08.` */
	cheque.impressao(req, res);
});

router.get('/:id/destino', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Títulos a pagar e a receber baixados com o cheque. Exige 117.09.' */
	cheque.destino(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Preenche uma folha em branco { folha, fornecedor, valor, emissao, vencimento, historico, plano, centro } e debita o valor na conta. Exige 117.02.' */
	cheque.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Altera o cheque { historico, vencimento, folha, plano, centro } (os campos aceitos dependem da situação). Exige 117.03.' */
	cheque.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Exclui os cheques (códigos separados por vírgula, tudo ou nada) e o lançamento de conta deles. Exige 117.04.' */
	cheque.delete(req, res);
});

router.post('/:id/descontar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Desconto de folha em branco { conta (destino, pode ser caixa aberto), valor, historico, centro }. Exige 117.06.' */
	cheque.descontar(req, res);
});

router.post('/:id/devolver', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Devolução { data, alinea, lancamento: estornar|excluir, plano, tarifa: { valor, plano, centro }, pagamento: { filial, tipo, plano, centro, fornecedor }, credito: { cliente } }. Exige 117.10.' */
	cheque.devolver(req, res);
});

router.post('/:id/reapresentar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques emitidos']
	   #swagger.description = 'Reapresentação de cheque devolvido { acao: compensar|devolver, data, plano, centro, alinea, tarifa, pagamento, credito }. Exige 117.10.' */
	cheque.reapresentar(req, res);
});

module.exports = router;
