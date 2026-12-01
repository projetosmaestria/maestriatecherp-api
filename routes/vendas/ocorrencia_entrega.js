var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ocorrencia = require("../../controllers/vendas/ocorrencia_entrega");

/* GET ocorrências de entrega (arquivo OCOREN) */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Ocorrências de entrega importadas do arquivo OCOREN (principal.ocorrencia_entrega). Exige 486.02 (Consultar ocorrências); sem paginação (<code>limit=-1</code>, exportação) exige também 486.04 (Relatórios). Só empresas liberadas para o usuário. Filtros: <code>data_inicial</code>/<code>data_final</code> (data da ocorrência, AAAA-MM-DD), <code>empresa</code>, <code>transportadora</code>, <code>cliente</code>, <code>arquivo</code>, <code>nota</code>, <code>pedido</code>, <code>efeito</code> (ENTREGUE, COLETA, PROBLEMA, INFORMA), <code>situacao</code> (A, N, M, E ou <code>pendente</code>), <code>codigo</code>, <code>ultima_por_nota=1</code>, <code>texto</code>, <code>avancado</code> (JSON; 422 se inválido), <code>somente_total=1</code>, <code>colunas=a,b,c</code>, <code>offset</code>, <code>limit</code>, <code>ordem=[{"campo":"data_hora","ordem":"desc"}]</code>.` */
	ocorrencia.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado das ocorrências de entrega (486.02).` */
	ocorrencia.filtros(req, res);
});

router.get('/arquivos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Arquivos OCOREN importados com as contagens e os erros por linha (486.02). Filtros: <code>data_inicial</code>/<code>data_final</code> (data da importação), <code>offset</code>, <code>limit</code>.` */
	ocorrencia.arquivos(req, res);
});

router.get('/codigos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Configurador: todos os códigos de ocorrência (00-99 e os do 5.0) com o efeito (ENTREGUE, COLETA, PROBLEMA, INFORMA) e quem é avisado; <code>padrao=true</code> quando ainda não foi configurado (486.02, 486.01 ou 486.05).` */
	ocorrencia.codigos(req, res);
});

router.put('/codigos/:codigo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Grava o efeito e os avisos de um código: <code>{ efeito, avisar_vendedor: "S"|"N", avisar_usuarios: [códigos], avisar_grupos: [códigos] }</code>. Exige 486.05 (Configurar ocorrências); 422 com todos os problemas.` */
	ocorrencia.gravarCodigo(req, res);
});

router.get('/relatorio', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Dados dos relatórios do desktop (486.04): <code>formato=entregas</code> (linhas) ou <code>agrupado</code> (grupos por ocorrência). Filtros: <code>empresa</code>, <code>transportadora</code>, <code>data_inicial</code>/<code>data_final</code>, <code>ultima=S</code>, <code>previsao=S</code>, <code>origem</code>. Até 20.000 linhas (<code>truncado</code>).` */
	ocorrencia.relatorio(req, res);
});

router.post('/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lê o arquivo <code>{ nome, conteudo (base64) }</code> (layout 3.1 ou 5.0, até 5 MB) e devolve a prévia sem gravar: resumo, linhas com a nota encontrada, efeito e situação, erros por linha e se o arquivo já foi importado. Exige 486.01.` */
	ocorrencia.previa(req, res);
});

router.post('/importar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Importa o arquivo <code>{ nome, conteudo (base64) }</code> numa transação: grava as ocorrências, aplica o efeito configurado (coleta/entrega no rastreio da nota, histórico, integrações) e avisa pelo sino. 409 se o arquivo já foi importado; 422 se não tiver ocorrência válida. Exige 486.01.` */
	ocorrencia.importar(req, res);
});

router.post('/reprocessar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Tenta casar de novo as ocorrências pendentes <code>{ ids: [] }</code> com as notas (486.03).` */
	ocorrencia.reprocessar(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Uma ocorrência e a linha do tempo da nota (todo o histórico do rastreio). 404 se de empresa não liberada (486.02).` */
	ocorrencia.show(req, res);
});

router.post('/:id/vincular', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vincula a ocorrência pendente à nota <code>{ nota: código }</code> e aplica o efeito (486.03). 409 se já vinculada, 422 se a nota não serve (outro número, cancelada, de terceiros), 404 se de empresa não liberada.` */
	ocorrencia.vincular(req, res);
});

module.exports = router;
