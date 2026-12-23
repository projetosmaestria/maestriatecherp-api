var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tabela = require("../../controllers/compra/tabela_preco_cadastro");
var recalculo = require("../../controllers/compra/tabela_preco_recalculo");

/*
 * Compras / Estoque > Custos e Preços > Tabelas de preços (cadastro do SAX Web). As vendas e a nota de entrada
 * continuam usando /tabela_precos (routes/financeiro/tabela_preco.js).
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compra'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Listagem do cadastro de tabelas de preços (tab_precos), com as contagens de produtos com preço, clientes, colaboradores e dependentes.<br><br>
		Quem não é supervisor nem acesso restrito só vê as tabelas liberadas a ele (tabprecos_vendedor).<br>
		<b>Filtros:</b> texto (descrição, código externo ou código), ativo (S/N), sem_base=1 (só tabelas sem tabela base), excluir (código a deixar de fora),
		avancado (JSON do filtro avançado), colunas (colunas extras da grid), somente_total=1, ordem, offset, limit.` */
	tabela.index(req, res);
});

/* Antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => tabela.filtros(req, res));
router.get('/niveis', verificarjwt, (req, res) => tabela.niveis(req, res));
router.get('/periodicidades', verificarjwt, (req, res) => tabela.periodicidades(req, res));

router.get('/:id/precos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compra'] */
	/* #swagger.description = `Preços dos produtos da tabela (só consulta), paginados: texto, situacao (com_preco, sem_preco, promocao), nivel, ordem, offset, limit.` */
	tabela.precos(req, res);
});
router.get('/:id/clientes', verificarjwt, (req, res) => tabela.clientes(req, res));
router.get('/:id/vendedores', verificarjwt, (req, res) => tabela.vendedores(req, res));
router.get('/:id/resumo', verificarjwt, (req, res) => tabela.resumo(req, res));

/* Mais ações */
router.post('/:id/padrao', verificarjwt, (req, res) => tabela.marcarPadrao(req, res));
router.post('/:id/consulta1', verificarjwt, (req, res) => tabela.marcarConsulta1(req, res));
router.post('/:id/consulta2', verificarjwt, (req, res) => tabela.marcarConsulta2(req, res));
router.post('/:id/duplicar', verificarjwt, (req, res) => tabela.duplicar(req, res));
router.post('/:id/recalculo/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compra'] */
	/* #swagger.description = `Prévia (nada é gravado) da cópia de preços para outra tabela ou da atualização pela tabela base. Exige 024.03 e 009.22.<br><br>
		<b>Corpo:</b> acao = copiar (desta para a tabela destino), base (esta tabela pela base dela) ou dependentes (as tabelas que dependem desta);
		destino, descontos e niveis (só em copiar; os dois últimos valem true se omitidos); tabelas (só em dependentes: códigos escolhidos; omitido, todas);
		filtro (aumentam, diminuem, novos, mesmo_preco, impedidos), localizar, offset, limit (até 200).<br>
		<b>Resposta:</b> data (preço, LBV e promoção antes e depois de cada produto), total e resumo (contagens por tabela, segundo_plano, avisos).` */
	recalculo.previa(req, res);
});
router.post('/:id/recalculo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compra'] */
	/* #swagger.description = `Grava a cópia de preços ou a atualização pela tabela base (mesmo corpo da prévia: acao, destino, descontos, niveis, tabelas). Exige 024.03 e 009.22.<br><br>
		Até 1.000 produtos grava na hora, tudo ou nada; acima, responde 202 com segundo_plano e avisa pela notificação. Produto sem preço na origem mantém o preço atual.<br>
		422: destino que depende de outra tabela, tabela sem base, sem dependentes, preço que ficaria zerado ou nada a gravar.` */
	recalculo.gravar(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compra'] */
	/* #swagger.description = `Tabela de preços com os níveis (LBV padrão e LBC calculado) e as tabelas dependentes, sem a lista de produtos (ver /:id/precos).` */
	tabela.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compra'] */
	/* #swagger.description = `Inclui a tabela (024.02). Corpo: descricao, ativo, site, codigo_externo, ajuste_custo (L/P), ajuste_desc (P/V), tabela_base_id,
		tipo_reajuste (PERCENTUAL/VALOR), reajuste, periodicidade_id, niveis [{ nivel, lbv }]. Cria as linhas zeradas de todos os produtos (prod_tabprecos e descmax_prod).` */
	tabela.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => tabela.update(req, res));

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compra'] */
	/* #swagger.description = `Exclui uma ou várias tabelas (códigos separados por vírgula), tudo ou nada: 409 se alguma for a padrão, a consulta 1 ou estiver em uso.` */
	tabela.delete(req, res);
});

module.exports = router;
