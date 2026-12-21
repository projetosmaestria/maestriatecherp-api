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
	/* #swagger.description = 'Dados da janela de baixa de recebimentos: ?codigos=1,2&data=AAAA-MM-DD. Títulos com juros e multa sugeridos, destino (caixa aberto), parâmetros, permissões (102.17, 102.22, 102.24, 102.25, 102.37, com o aviso), boleto registrado no banco (boleto_banco: { pelo_saxweb, motivo }), crédito do cliente, contas, contas Pix, cartões e empresas. Permissão 102.08.' */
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
router.get('/pagar/cheques', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Cheques para a baixa de pagamentos: ?tipo=contas (contas com talão liberadas: texto, limit, offset) | folhas&conta= (folhas em branco do talão) | recebidos (cheques recebidos em carteira para repassar: texto, limit, offset). Permissão 115.07.' */
	baixa.chequesPagar(req, res);
});
router.get('/pagar/credito', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Saldo de crédito de um fornecedor para usar na baixa de pagamentos: ?fornecedor=. Permissão 115.07.' */
	baixa.creditoFornecedor(req, res);
});
router.get('/pagar/contabil', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Lote contábil de uma baixa de pagamentos: ?cod_baixa=. Devolve { integrar: false, motivo } sem a integração (módulo Contábil e estrutura contábil com INTEGRAR_CONTAS_PAGAR e CONTAB_BAIXA_PAGAR) ou a sugestão: competência da empresa no mês, total, histórico, crédito (conta contábil da conta movimento) e os lotes já gravados. Permissão 115.07.' */
	baixa.contabilPagar(req, res);
});
router.get('/pagar/contabil/contas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Contas analíticas ativas do plano contábil para o lote da baixa: ?texto=&limit=&offset= (nome, código contábil ou reduzido). Permissão 115.07.' */
	baixa.contasContabeis(req, res);
});
router.post('/pagar/contabil', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Grava o lote contábil da baixa: { cod_baixa, historico, lancamentos: [{ debito, credito, valor, historico }] } (total = total da baixa, competência aberta, contas analíticas ativas; um lote por baixa). Com { cod_baixa, recusar: true } só registra no log que o usuário não contabilizou agora. Permissão 115.07.' */
	baixa.gravarContabilPagar(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Baixa títulos. A receber (R): { tipo: R, titulos: [{ codigo, desconto, juros, multa }], data, conta (sem caixa), conciliar, antecipar, orcamento (pedido de venda da antecipação: obrigatório com antecipar a partir do início da nota de débito da empresa, 422 sem ele ou com pedido de outro cliente/empresa, não aprovado ou já faturado; cria a pendência da nota de débito, devolvida em nota_debito { id, prazo }), parcial, troco, historico, formas: { dinheiro, pix: { valor, conta }, cheques: [{ banco, agencia, conta, numero, valor, juros, vencimento, emitente, filial_deposito }], cartoes: [{ cartao, valor, parcelas, vencimento, doc, autorizacao }], credito: { cliente, valor } } } (sem formas: { especie: D|X, conta_pix } baixa o total). Título com boleto registrado no banco: a baixa do boleto é pedida ao banco antes; se o banco não baixar, responde 409 { boleto_nao_baixado: true, boletos: [{ codigo, documento, motivo }] } e nada é baixado, e boleto_em_aberto: true baixa o título mesmo assim. A pagar (P): { tipo: P, titulos, data, especie: D|X, conta, historico, conciliar, valor (sem formas), troco, antecipar, parcial, superior, formas: { dinheiro, credito: { valor, fornecedor }, cheques_emitidos: [{ folha, valor, vencimento }], cheques_recebidos: [codigo] } }. Com o caixa do usuário aberto, entra no caixa; sem caixa, na conta. Permissões 102.08 (e 102.17, 102.22, 102.24, 102.25, 102.37) e 115.07 (115.15 para não aprovados; sem ela, liberacao: { usuario, senha } de um supervisor, registrada no log).' */
	baixa.baixar(req, res);
});
router.post('/estorno', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Estorna a baixa de um título: { tipo: R|P, codigo, simular? }. A receber: desfaz a baixa inteira (títulos baixados juntos, cheques, cartões e créditos); recebimento antecipado com a nota de débito emitida responde 409 (estorne/cancele a nota antes) e a pendência não emitida é cancelada. A pagar: desfaz o título (e os originais do agrupamento), o crédito do fornecedor, os cheques emitidos/recebidos que nenhum outro título da baixa usa e o lote contábil aberto da baixa (lote encerrado bloqueia). Com simular, só devolve o que seria desfeito. Permissões 102.09 (receber) e 115.08 (pagar).' */
	baixa.estornar(req, res);
});

module.exports = router;
