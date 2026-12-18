const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const nd = require('../../controllers/vendas/nota_debito_antecipacao');

/* Venda e Faturamento > Vendas > Notas de débito de antecipações (permissão 1053, Reforma Tributária, chamado 52508). */

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas de débito de antecipações']
	   #swagger.description = 'Empresas liberadas, o que o usuário pode (acessar, emitir, dispensar, relatorios), situações, prazos, campos do filtro avançado, filtros prontos e colunas da grid. Exige 1053.01.' */
	nd.filtros(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas de débito de antecipações']
	   #swagger.description = `Antecipações recebidas que exigem a nota de débito (NF-e finalidade débito, tipo 06). Filtros: situacao (PENDENTE,EMITIDA,DISPENSADA,CANCELADA),
	   filial, cliente, pedido, de/ate (data do recebimento), prazo (vencido | vencendo = hoje ou amanhã | no_prazo; só pendentes), texto (cliente, CPF/CNPJ, pedido, número da nota);
	   avancado (filtro avançado, JSON; 422 se inválido); colunas (a,b,c); ordem (id, cliente, pedido, data_recebimento, valor, prazo_emissao, situacao, filial, criado_em) e direcao;
	   somente_total=1 (só a contagem); offset, limit (-1 = todos); exportar=1 exige 1053.04. Resposta { total, data, colunas, totais: { valor, pendentes, vencidas } }.
	   Só as empresas liberadas ao usuário. Exige 1053.01.` */
	nd.index(req, res);
});
router.get('/:id/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas de débito de antecipações']
	   #swagger.description = 'Resumo para a prévia lateral (cliente, pedido, recebimento, prazo, notas de débito e de venda, o que pode ser feito). 404 se de empresa não liberada. Exige 1053.01.' */
	nd.resumo(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas de débito de antecipações']
	   #swagger.description = 'Antecipação com as notas e, se pendente, a prévia da nota de débito (previa.itens rateados pelo pedido e previa.problemas do que falta configurar). Exige 1053.01.' */
	nd.ver(req, res);
});
router.post('/:id/emitir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas de débito de antecipações']
	   #swagger.description = `Emite a nota de débito da antecipação pendente pela nota de saída (transação e série dos parâmetros da empresa; itens do pedido com o valor recebido rateado;
	   CFOP 5.949/6.949; sem estoque, financeiro, crédito ou comissão). Não transmite: a transmissão é feita na tela da nota. 409 se já emitida, dispensada ou cancelada;
	   422 sem a configuração ou com recusa da nota. Resposta da nota de saída (nota, numero, serie, total, avisos) mais antecipacao e itens. Exige 1053.02.` */
	nd.emitir(req, res);
});
router.post('/:id/dispensar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas de débito de antecipações']
	   #swagger.description = 'Dispensa a nota de débito da antecipação pendente { motivo } (pelo menos 5 caracteres; 422 sem ele). Exige 1053.03.' */
	nd.dispensar(req, res);
});
router.post('/:id/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas de débito de antecipações']
	   #swagger.description = 'Cancela a antecipação pendente ou dispensada { motivo }; emitida só depois de a nota de débito ser cancelada (409 com a nota). Exige 1053.03.' */
	nd.cancelar(req, res);
});

module.exports = router;
