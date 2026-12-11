const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_ppcp');
const previsao = require('../../controllers/ppcp/previsao_carregamento');
const datas = require('../../controllers/ppcp/previsao_carregamento_datas');

// PPCP > Previsão de carregamento (1028): itens dos pedidos com OP agrupados por pedido, indicadores e checklist

router.get('/', verificarjwt, exigir('1028.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Previsão de carregamento: pedidos de venda com ordem de produção (empresas liberadas para o usuário), cada um com os itens e a situação de cada item (carregado, concluido, aguardando, pendente), e os indicadores do filtro (pedidos, itens, quantidade por situação, atrasados).<br><br>
		Pagina por pedido (<code>limit</code>, padrão 20). <code>modo=itens</code> devolve os itens sem agrupar (exportação). <code>somente_total=1</code> devolve só o total e os indicadores.` */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca por pedido, cliente, produto, projeto ou OP.' } */
	/* #swagger.parameters['pedido'] = { in: 'query', type: 'string', description: 'Número ou código do pedido.' } */
	/* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Nome do cliente.' } */
	/* #swagger.parameters['dealer'] = { in: 'query', type: 'string', description: 'Código da rede/grupo do cliente (dealer), ou &quot;sem&quot;.' } */
	/* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'carregado, concluido, aguardando ou pendente (situação do item).' } */
	/* #swagger.parameters['pedidos'] = { in: 'query', type: 'string', description: 'abertos (padrão: aprovados e faturados parcialmente) ou todos.' } */
	/* #swagger.parameters['data_de'] = { in: 'query', type: 'string', description: 'Data programada a partir de (AAAA-MM-DD).' } */
	/* #swagger.parameters['data_ate'] = { in: 'query', type: 'string', description: 'Data programada até (AAAA-MM-DD).' } */
	/* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes pedidos (códigos separados por vírgula).' } */
	/* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON; catálogo em GET /previsao_carregamento/filtros). 422 se inválido.' } */
	/* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordem dos pedidos: pedido, data_pedido, cliente ou data_programada (com direcao asc/desc).' } */
	/* #swagger.parameters['ordem_itens'] = { in: 'query', type: 'string', description: 'Ordem dos itens em JSON [{&quot;campo&quot;,&quot;ordem&quot;}] com uma coluna do catálogo (grid_preferencia/previsao_carregamento).' } */
	previsao.lista(req, res);
});

router.get('/filtros', verificarjwt, exigir('1028.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Catálogo do filtro avançado da previsão de carregamento, filtros prontos e as listas de dealers e empresas.` */
	previsao.filtros(req, res);
});

router.get('/checklist', verificarjwt, exigir('1028.02'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Checklist de carregamento de até 10 pedidos: cabeçalho (cliente, dealer, cidade/UF, região, VT, survey, projeto, empresa), todos os itens do pedido e os insumos empenhados nas OPs do pedido.` */
	/* #swagger.parameters['pedidos'] = { in: 'query', type: 'string', description: 'Códigos dos pedidos, separados por vírgula (até 10).', required: true } */
	previsao.checklist(req, res);
});

router.get('/historico_datas', verificarjwt, exigir('1028.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Histórico simplificado de uma data da previsão de carregamento: prazo original (o valor antes da primeira alteração ou o atual), quantas vezes foi alterada e a lista (data e hora, usuário, de, para), mais recente primeiro.<br><br>
		<code>campo=survey</code>: survey do projeto do pedido. <code>campo=programada</code>: data programada do item (previsão das OPs do pedido e do produto), com as OPs e a situação de cada uma.` */
	/* #swagger.parameters['campo'] = { in: 'query', type: 'string', description: 'survey ou programada.', required: true } */
	/* #swagger.parameters['pedido'] = { in: 'query', type: 'integer', description: 'Código do pedido.', required: true } */
	/* #swagger.parameters['produto'] = { in: 'query', type: 'integer', description: 'Produto do item (campo=programada).' } */
	datas.historico(req, res);
});

router.put('/data_programada', verificarjwt, exigir('1028.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Altera a data programada do item: grava a previsão (PREVISAO) de todas as OPs do pedido com o produto, mantendo a hora. Exige 424.03 (Alterar ordem de produção). OP encerrada: 422 e nada é gravado. Log por OP alterada.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { pedido: 123, produto: 456, data: '2026-11-20' } } */
	datas.dataProgramada(req, res);
});

router.put('/survey', verificarjwt, exigir('1028.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Grava (ou limpa, com data vazia) o survey do projeto (obra) do pedido: DATA_SURVEY de publico.projeto, o mesmo campo do cadastro de projetos. Exige 1023.03 (Alterar projetos). Pedido sem projeto: 422.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { pedido: 123, data: '2026-11-20' } } */
	datas.survey(req, res);
});

module.exports = router;
