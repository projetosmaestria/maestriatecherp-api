var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var agrupamento = require('../../controllers/financeiro/agrupamento_titulos');

/* :tipo = R (contas a receber) ou P (contas a pagar). Permissões: 135.01 (Recebimentos > Agrupar/desmembrar) e 136.01
   (Pagamentos > Agrupar/desmembrar); cancelar: 102.12 / 115.10; rateio do pagar: 115.21. */

router.get('/:tipo/inicio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Agrupamento/desmembramento']
	   #swagger.description = `Abre a tela: parâmetros que mudam a regra (SEGUNDO_AGRUPAMENTO, ATUALIZAR_TITULOS_INDICE_FINAN, TIPO_PGTO_COMIS),
	   permissões de cancelar e de rateio e, com <code>titulo</code>, os filtros a partir dele (cliente/fornecedor, tipo, plano e empresa).
	   Exige 135.01 (R) ou 136.01 (P) (403).` */
	agrupamento.inicio(req, res);
});

router.get('/:tipo/titulos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Agrupamento/desmembramento']
	   #swagger.description = `Títulos em aberto que podem ser agrupados (como o desktop: não baixados, não agrupados e, no receber, não
	   descontados nem em cartório, caução ou perdido; títulos gerados por agrupamento só com SEGUNDO_AGRUPAMENTO = S), com juros e multa de hoje
	   pelo tipo de recebimento. Filtros: pessoa (cliente/fornecedor), plano, tipo_recebimento, vencimento_inicial, vencimento_final, filial.
	   Seguem as empresas liberadas e as regras de visibilidade das listagens de contas a receber/pagar. Até 500 títulos (mais = true acima disso: use os filtros).` */
	agrupamento.titulos(req, res);
});

router.get('/:tipo/parcelas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Agrupamento/desmembramento']
	   #swagger.description = `Parcelas novas sugeridas (GeraParcelas do desktop): total, quantidade, modo (intervalo = a cada N dias;
	   dia = todo dia N do mês), primeira (dias ou meses até a primeira) e intervalo (dias ou dia do mês). A última parcela fecha a diferença.` */
	agrupamento.parcelas(req, res);
});

router.get('/:tipo/rateio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Agrupamento/desmembramento']
	   #swagger.description = `Só contas a pagar: rateio dos títulos originais (codigos separados por vírgula; título sem rateio vira uma
	   linha de 100% com o plano e o centro de custo dele) e a sugestão para as parcelas novas, somada por plano, centro de custo, projeto e
	   atividade, com o percentual sobre o total.` */
	agrupamento.rateio(req, res);
});

router.post('/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Agrupamento/desmembramento']
	   #swagger.description = `Efetua o agrupamento/desmembramento. <b>Corpo:</b> codigos (títulos originais), juros, multa, desconto,
	   parcelas [{ parcela, documento, valor, vencimento, competencia (MM/AAAA) }] (a soma precisa ser o total: originais + juros + multa −
	   desconto), dados { filial, serie, pessoa, tipo_recebimento, plano, centro, vendedor (só R, obrigatório) } e, só no pagar, rateio
	   [{ plano, centro, projeto, atividade, percentual }] somando 100% (exige 115.21). Os títulos novos nascem em aberto com o grupo em
	   AGRUP_ORIGEM; os originais ficam com AGRUP_DESTINO = grupo e desconto zerado. 422 com a lista dos problemas; 409 se um título mudou.
	   Registrado no log de auditoria de cada título.` */
	agrupamento.efetivar(req, res);
});

router.post('/:tipo/:id/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Agrupamento/desmembramento']
	   #swagger.description = `Cancela o agrupamento/desmembramento que gerou o título :id: os títulos de origem voltam a ficar em aberto
	   e os gerados (com o rateio deles) são excluídos. 409 com a lista quando algum gerado foi baixado, descontado, agrupado de novo ou tem
	   boleto; 422 se o título não foi gerado por agrupamento. Exige 102.12 (R) ou 115.10 (P). Registrado no log de auditoria.` */
	agrupamento.cancelar(req, res);
});

module.exports = router;
