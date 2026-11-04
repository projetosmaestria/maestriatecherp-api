var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var baixa = require('../../controllers/financeiro/baixa_titulos');

/* Baixa de títulos a receber e a pagar (ponto único: services/financeiro/baixa/). */

router.get('/destino', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Onde a baixa entra agora: o caixa aberto do usuário ou a conta a informar.' */
	baixa.destino(req, res);
});
router.get('/preparar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Dados da janela de baixa de recebimentos: ?codigos=1,2&data=AAAA-MM-DD. Títulos com juros e multa sugeridos, destino (caixa aberto), parâmetros, permissões (102.17, 102.22, 102.24, 102.25, 102.37, com o aviso), crédito do cliente, contas, contas Pix, cartões e empresas. Permissão 102.08.' */
	baixa.preparar(req, res);
});
router.get('/credito', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Crédito disponível de um cliente para a baixa: ?cliente=&filial= (empresa do título, para o bloqueio de crédito). Permissão 102.08.' */
	baixa.credito(req, res);
});
router.get('/cartoes/simular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Recebíveis de um cartão na baixa: ?cartao=&valor=&parcelas=&vencimento=&data= (valor bruto, líquido e data de crédito de cada parcela).' */
	baixa.simularCartao(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Baixa títulos. A receber (R): { tipo: R, titulos: [{ codigo, desconto, juros, multa }], data, conta (sem caixa), conciliar, antecipar, parcial, troco, historico, formas: { dinheiro, pix: { valor, conta }, cheques: [{ banco, agencia, conta, numero, valor, juros, vencimento, emitente, filial_deposito }], cartoes: [{ cartao, valor, parcelas, vencimento, doc, autorizacao }], credito: { cliente, valor } } } (sem formas: { especie: D|X, conta_pix } baixa o total). A pagar (P): { tipo: P, titulos, data, especie: D|X, conta, historico }. Com o caixa do usuário aberto, entra no caixa; sem caixa, na conta. Permissões 102.08 (e 102.17, 102.22, 102.24, 102.25, 102.37) e 115.07 (115.15 para não aprovados).' */
	baixa.baixar(req, res);
});
router.post('/estorno', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Estorna a baixa de um título: { tipo: R|P, codigo, simular? }. A receber: desfaz a baixa inteira (títulos baixados juntos, cheques, cartões e créditos); com simular, só devolve o que seria desfeito. Permissões 102.09 (receber) e 115.08 (pagar).' */
	baixa.estornar(req, res);
});

module.exports = router;
