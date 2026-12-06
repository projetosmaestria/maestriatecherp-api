const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const deposito = require('../../controllers/financeiro/deposito_cheque');

/*
 * Financeiro > Recebimentos > Depósitos de cheques (permissão 126). As rotas fixas vêm antes de /:id.
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = `Depósitos de cheques (financeiro.depositos) das empresas liberadas ao usuário, com o resumo por situação.<br><br>
	   <b>Filtros:</b> situacao (A a efetuar | D efetuado), texto (empresa, conta, plano, histórico; número também no código, no valor e nos números dos
	   cheques), conta, filial, plano, deposito_inicial/final, cadastro_inicial/final, valor_inicial/final, avancado (JSON do filtro avançado),
	   colunas, ordem, offset, limit, somente_total=1, sem_resumo=1.<br><br>Exige a permissão 126.01 (403).` */
	deposito.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = 'Catálogo do filtro avançado (campos, operadores, opções, filtros prontos) e as situações.' */
	deposito.filtros(req, res);
});

router.get('/novo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = 'O que o cadastro precisa: data de hoje, empresas liberadas, empresa do login e o parâmetro Informar a empresa no cheque recebido. Exige 126.01.' */
	deposito.novo(req, res);
});

router.get('/contas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = 'Contas para o depósito (ativas, liberadas ao usuário, sem caixa): texto, limit, offset. Exige 126.01.' */
	deposito.contas(req, res);
});

router.get('/cheques', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = 'Cheques em carteira fora de outro depósito (mais os do depósito em alteração): deposito, texto, filial (empresa do cheque), vencimento_inicial/final. Até 1000. Exige 126.01.' */
	deposito.cheques(req, res);
});

router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = 'Linhas do relatório com os filtros da listagem (até 2000); detalhado=1 traz os cheques de cada depósito. Exige 126.07.' */
	deposito.relatorio(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = 'Depósito com os cheques (e o lançamento de cada um), o que a situação permite (acoes) e os totais. Exige 126.01.' */
	deposito.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = 'Novo depósito { data_deposito, conta, plano, centro, filial, historico, cheques: [códigos], efetuar }. Os cheques passam a Depositado; com efetuar: true os créditos já são lançados. Exige 126.02 (e 126.04 para efetuar).' */
	deposito.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = 'Altera o depósito a efetuar (mesmo corpo do novo); cheques retirados voltam para a carteira. Exige 126.03 (e 126.04 para efetuar).' */
	deposito.update(req, res);
});

router.post('/:id/efetuar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = 'Efetua o depósito: um crédito por cheque na conta, na data do depósito (que não pode ser futura). Exige 126.04.' */
	deposito.efetuar(req, res);
});

router.post('/:id/estornar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = 'Estorna o depósito efetuado: exclui os créditos (recusa com 409 se algum estiver conciliado) e o depósito volta a ficar a efetuar. Exige 126.05.' */
	deposito.estornar(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Depósitos de cheques']
	   #swagger.description = 'Exclui os depósitos a efetuar (códigos separados por vírgula, tudo ou nada); os cheques voltam para a carteira. Exige 126.06.' */
	deposito.delete(req, res);
});

module.exports = router;
