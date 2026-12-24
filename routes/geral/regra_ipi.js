const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/geral/regra_ipi');

/* Venda e Faturamento > Tributações > Regras de IPI e II (permissão 357). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IPI e II']
	   #swagger.description = `Regras de tributação do IPI e do II (publico.regras_ipi_ii) na ordem do cálculo, com o resumo de operação, CST,
	   IPI, produtos, transações e destino. Filtros: texto (descrição; número também no código; dois dígitos também no CST), avancado, colunas,
	   ordem, offset, limit, somente_total=1. Só as regras de todas as empresas e as das empresas liberadas ao usuário. Exige 357.01.` */
	regra.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IPI e II']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela (CSTs, regimes, livros, enquadramentos, selos, origens, empresas liberadas ao usuário).' */
	regra.filtros(req, res);
});
router.get('/busca/:lista', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IPI e II']
	   #swagger.description = 'Busca de itens para as listas (P produtos, C classificações fiscais, G grupos, O origens, L cidades, T transações das empresas liberadas, com ?filial=): texto, offset, limit. Devolve { total, data: [{ codigo, filial, nome, detalhe }] }.' */
	regra.busca(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IPI e II']
	   #swagger.description = 'Regra completa: operação, emitente, destinatário (UFs), cidades, transações, produtos, IPI e II. Regra de empresa não liberada ao usuário responde 404; transações de empresa não liberada vêm só como quantidade em transacoes.ocultas. Exige 357.01.' */
	regra.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IPI e II']
	   #swagger.description = 'Nova regra (mesmo formato do GET /:id). Também recebe vigencia_inicio (AAAA-MM-DD, vazio = hoje) e simulacao (comprovante de POST /regra_imposto/IPI_II/simular, obrigatório para o contador). 201 gravada; 202 programada para a data ou aguardando aprovação. Recusa (409) a regra equivalente a outra e (422) empresa ou transação de empresa não liberada ao usuário. Exige 357.02.' */
	regra.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IPI e II']
	   #swagger.description = 'Altera a regra (mesmo corpo do POST). 200 gravada; 202 programada ou aguardando aprovação; 409 se já há alteração pendente. Regra de empresa não liberada responde 404; as transações ocultas continuam na regra. Exige 357.03.' */
	regra.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IPI e II']
	   #swagger.description = 'Exclui as regras (códigos separados por vírgula, tudo ou nada), com os itens e as UFs. Recusa (409) também a regra com alteração pendente. Recusa (409) regra gravada em vendas, espelhos, compras ou orçamentos. Exige 357.04.' */
	regra.delete(req, res);
});

module.exports = router;
