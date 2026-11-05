var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var separacao_ocorrencia = require("../../controllers/vendas/separacao_ocorrencia");

/* GET ocorrências da separação */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as leituras recusadas na separação por leitor (aplicação SAX Separação; tabela xlog.separacao_ocorrencia) com produto, colaborador, pedido, cliente e empresa. Exige 1017.01 (Consultar); sem paginação (<code>limit=-1</code>, usado pela exportação) exige também 1017.02 (Relatórios). Só empresas liberadas para o usuário. Filtros combináveis: <code>data_inicial</code>/<code>data_final</code> (AAAA-MM-DD), <code>tipo</code> (NAO_ENCONTRADO, FORA_DO_PEDIDO, ACIMA_DO_VENDIDO, LOTE_SERIE, PRODUTO_INATIVO, OUTRO; vários separados por vírgula), <code>usuario</code> (vários por vírgula), <code>produto</code> (0 = código não encontrado), <code>orcamento</code>, <code>empresa</code>, <code>sessao</code>, <code>texto</code> (código lido, produto, cliente, mensagem ou nº do pedido), <code>avancado</code> (JSON; 422 se inválido), <code>somente_total=1</code>, <code>colunas=a,b,c</code>, <code>offset</code>, <code>limit</code> e <code>ordem=[{"campo":"data_hora","ordem":"desc"}]</code>.` */
	separacao_ocorrencia.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado das ocorrências da separação (1017.01): <code>campos</code>, <code>atalhos</code> e <code>opcoes</code> (tipos, colaboradores com separação e empresas liberadas para o usuário).` */
	separacao_ocorrencia.filtros(req, res);
});

/* GET estatísticas */
router.get('/resumo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Estatísticas com os mesmos filtros da listagem (1017.01): <code>totais</code> (sessões, leituras aceitas, ocorrências, tentativas, taxa_erro em % = ocorrências ÷ (leituras aceitas + ocorrências), média por sessão), <code>por_tipo</code>, <code>produtos</code> (ranking dos itens com mais ocorrências, com a quebra por tipo), <code>colaboradores</code> (ocorrências, sessões, leituras e taxa de erro) e <code>evolucao</code> (por dia). As sessões seguem só período, colaborador, pedido e empresa; <code>filtros_so_ocorrencia</code> indica filtros que valem só para as ocorrências. <code>limite</code> (padrão 10) limita os rankings.` */
	separacao_ocorrencia.resumo(req, res);
});

module.exports = router;
