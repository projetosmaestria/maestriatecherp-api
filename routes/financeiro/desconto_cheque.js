const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const desconto = require('../../controllers/financeiro/desconto_cheque');

/*
 * Financeiro > Movimento de cheques > Descontos de cheques (permissão 128). As rotas fixas vêm antes de /:id.
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = `Descontos de cheques (financeiro.desc_cheques) das empresas liberadas ao usuário, com o resumo por situação.<br><br>
	   <b>Filtros:</b> situacao (A aberto | D descontado), texto (empresa, conta, fornecedor, histórico; número também no código, no valor e nos números dos
	   cheques), conta, filial, fornecedor, campo_data (cadastro | desconto | efetivacao) com data_inicial/final, valor_inicial/final (total dos cheques),
	   avancado (JSON do filtro avançado), colunas, ordem, offset, limit, somente_total=1, sem_resumo=1.<br><br>Exige a permissão 128.01 (403).` */
	desconto.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = 'Catálogo do filtro avançado (campos, operadores, opções, filtros prontos) e as situações.' */
	desconto.filtros(req, res);
});

router.get('/novo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = 'O que o cadastro precisa: data de hoje, empresas liberadas com o cliente padrão de cada uma, empresa do login e o parâmetro Permitir desconto de cheque com data retroativa. Exige 128.01.' */
	desconto.novo(req, res);
});

router.get('/contas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = 'Contas para o desconto (ativas, liberadas ao usuário, sem caixa): texto, limit, offset. Exige 128.01.' */
	desconto.contas(req, res);
});

router.get('/cheques', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = 'Cheques em carteira fora de outro desconto e de depósito (mais os do desconto em alteração): desconto, filial (empresa do desconto), texto, vencimento_inicial/final. Até 1000. Exige 128.01.' */
	desconto.cheques(req, res);
});

router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = 'Descontos com os cheques (dias, % e juros), os cheques de entrada, o prazo médio e a taxa mensal: codigos (selecionados) ou os filtros da listagem; até 2000. Exige 128.07.' */
	desconto.relatorio(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = 'Desconto com os cheques, os cheques de entrada, os pagamentos dos encargos, os totais e o que a situação permite. 404 fora das empresas liberadas. Exige 128.01.' */
	desconto.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = 'Novo desconto { data_desconto, filial, conta, fornecedor, cliente, plano_dinheiro, plano_juros, plano_iof, plano_tarifas, centro, historico, valor_iof, valor_tarifas, cheques: [{ codigo, valor_juros }], entradas: [{ banco, agencia, conta, numero, valor, vencimento, emitente }], efetuar }. 422 com a lista de problemas; 409 se um cheque não está mais livre. Exige 128.02 (e 128.04 com efetuar).' */
	desconto.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = 'Altera o desconto aberto (mesmo corpo do novo); os cheques retirados voltam para a carteira. Exige 128.03 (e 128.04 com efetuar).' */
	desconto.update(req, res);
});

router.post('/:id/efetuar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = 'Efetua o desconto na data do desconto: créditos na conta, cheques de entrada cadastrados e pagamentos dos encargos já pagos. Exige 128.04.' */
	desconto.efetuar(req, res);
});

router.post('/:id/estornar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = 'Estorna o desconto efetuado (volta a Aberto). 409 com lançamento conciliado, cheque com o desconto cancelado ou cheque de entrada movimentado. Exige 128.05.' */
	desconto.estornar(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Descontos de cheques']
	   #swagger.description = 'Exclui os descontos abertos informados (códigos separados por vírgula), tudo ou nada; os cheques voltam para a carteira. Exige 128.06.' */
	desconto.delete(req, res);
});

module.exports = router;
