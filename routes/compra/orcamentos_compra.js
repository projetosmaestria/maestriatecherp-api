var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var orcamentos = require("../../controllers/compra/orcamento_compra");

/* Orçamentos de compra: listagem, cadastro (SAX Web) e aprovação (aplicativo e SAX Web). Contrato em docs/aprovacao_orcamentos_compra.md */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os orçamentos de compra (cad_comp) — padrão: em aberto (situacao=EA), os mais antigos primeiro. Filtros: <code>situacao</code> (lista, ex.: EA,AI, ou <code>todas</code>), <code>filial</code>, <code>fornecedor</code>, <code>comprador</code>, <code>data_inicio</code>/<code>data_fim</code> (cadastro), <code>texto</code> (fornecedor, comprador, número ou pedido do fornecedor), <code>ordem</code> (JSON [{campo, ordem}]: codigo, data_cadastro, data_recebimento, fornecedor, comprador, total_geral, situacao, empresa), <code>offset</code>, <code>limit</code> (até 100; -1 = todos, para exportação). <code>tipo</code>: <code>orcamento</code> (EA, RE e cancelados sem data do pedido; exige 027.01) ou <code>pedido</code> (AI, AP, FP, FI, BM e cancelados com data do pedido; exige 028.01; período pela data do pedido), como as abas do desktop; com o tipo, sem <code>situacao</code> = todas as do tipo. Sem tipo exige 027.01 (Consultar). Devolve <code>total</code>, <code>valor_total</code> e <code>permissoes: { aprovar, reprovar, alterar }</code> do usuário.` */
    orcamentos.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	orcamentos.filtros(req, res);
});

router.get('/analise', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do relatório "Análise de compras" de até 10 orçamentos (<code>codigos=1,2,3</code>, na ordem informada). Para cada item: a última compra (nota fiscal de entrada até hoje, sem as do próprio orçamento), com variação de preço e se o fornecedor é diferente, e o giro desde 01/01 do ano corrente (no mínimo os últimos 180 dias): compras, intervalo médio, dias desde a última, ritmo, quantidade média e as últimas quantidades. Exige 027.05 (Relatórios).` */
    orcamentos.analise(req, res);
});

router.get('/impressao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados da impressão (PDF para enviar ao fornecedor) de até 10 orçamentos/pedidos (<code>codigos=1,2,3</code>, na ordem informada): empresa do orçamento (com logo e as casas decimais de compras de Empresa &gt; Parâmetros), fornecedor com contato, comprador, solicitante, setor, itens com o código do produto no fornecedor, referência e marca, serviços, parcelas, frete, transportadora, entrega, observações e totais. Exige 027.06 (Visualizar) para orçamentos e 028.04 (Visualizar) para pedidos, como no desktop. 404 se algum código não existir ou for de empresa não liberada.` */
    require("../../controllers/compra/orcamento_compra_impressao").impressao(req, res);
});

router.get('/padroes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Sugestões para um orçamento novo: empresa, setor de estoque, centro de custo e tipo de pagamento do último orçamento do usuário (ou do último lançado), o usuário como comprador e as opções de frete. Exige 027.01.` */
    orcamentos.padroes(req, res);
});

router.get('/produto/:codigo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados para lançar o produto no orçamento: unidades de compra (padrão de entrada primeiro), último custo, custo médio, estoque atual, última compra e última compra do <code>fornecedor</code> informado (para sugerir o preço). Exige 027.01.` */
    orcamentos.produto(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui um orçamento em aberto (EA) com itens e parcelas. Corpo: <code>filial, fornecedor, comprador, solicitante, setor, centro_custo, status, data_recebimento, contato, numero_pedido_fornecedor, tipo_frete (S/F/C/T), valor_frete, outras_despesas, forma_pagamento, primeiro_pgto, intervalo_pgto, tipo_recebimento, observacoes, itens: [{ produto, item_unidade, quantidade, unitario, desconto, complemento }], parcelas: [{ vencimento, valor }]</code>. Totais calculados pela API; as parcelas precisam somar o total. <code>retrabalho_id</code> (opcional) liga o orçamento a um retrabalho (<code>GET /retrabalho/busca</code>): vazio ou nulo = sem retrabalho; 422 se não existir ou for de empresa não liberada. Exige 027.02 (Novo). 422 com a lista de problemas.` */
    orcamentos.criar(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera um orçamento em aberto (mesmo corpo da inclusão; itens e parcelas são regravados; sem <code>retrabalho_id</code> no corpo, o vínculo gravado é mantido). Num orçamento rateado, se o valor ou as parcelas mudarem, o rateio é refeito com os mesmos percentuais e a resposta traz <code>aviso_rateio</code>. Exige 027.03 (Alterar). 409 se não estiver mais em aberto; 422 com a lista de problemas.` */
    orcamentos.alterar(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Orçamento de compra com fornecedor, comprador, parcelas, observações e itens (com <code>analise=0</code>, sem o histórico de compras e o giro). Cada item traz a <code>ultima_compra</code> (nota fiscal de entrada mais recente do produto, com variação de preço e se o fornecedor é diferente), as <code>compras_anteriores</code> (as 5 anteriores à última) e o <code>giro</code> dos últimos 180 dias (compras, intervalo médio, ritmo, quantidade média, saídas do estoque e estoque atual). Exige 027.01.` */
    orcamentos.read(req, res);
});

router.post('/:id/aprovar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Aprova o orçamento em aberto como o SAX desktop: situação AI, data do pedido, data/hora e usuário da aprovação; acrescenta uma observação ("pelo SAX Web" quando o corpo traz <code>origem: 'web'</code>) e grava o log. Exige 027.10 (Aprovar). 409 se não estiver mais em aberto.` */
    orcamentos.aprovar(req, res);
});

router.post('/:id/reprovar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Reprova o orçamento em aberto: corpo <code>{ "motivo": "..." }</code> (obrigatório, até 500 caracteres). Grava situação RE, data/hora e usuário, o motivo nas observações do orçamento e o log. Exige 027.07 (Reprovar).` */
    orcamentos.reprovar(req, res);
});

/* Prévia e "Mais ações" da listagem (controllers/compra/orcamento_compra_acoes.js), com as permissões do desktop */
const acoes = require('../../controllers/compra/orcamento_compra_acoes');
router.get('/:id/tipo', verificarjwt, (req, res) => acoes.tipo(req, res));
router.get('/:id/resumo', verificarjwt, (req, res) => acoes.resumo(req, res));
/* Rateio por parcela (controllers/compra/orcamento_compra_rateio.js) */
const rateioCompra = require('../../controllers/compra/orcamento_compra_rateio');
router.get('/:id/rateios', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Rateio do orçamento/pedido de compra por plano financeiro, centro de custo, projeto e atividade: <code>parcelas</code> com valor e <code>linhas</code>, a <code>sugestao</code> do cadastro, o <code>bloqueio</code> (cancelado, reprovado, baixado ou faturado: só leitura) e <code>pode_alterar</code>. Exige 027.01 (orçamento) ou 028.01 (pedido).` */
    rateioCompra.consultar(req, res);
});
router.put('/:id/rateios', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava o rateio de todas as parcelas: corpo <code>{ "parcelas": [{ "parcela": 1, "linhas": [{ "plano": 12, "centro": 3, "projeto": 0, "atividade": 0, "valor": 100.5, "percentual": 60 }] }] }</code>. O plano é obrigatório e a soma de cada parcela tem de fechar com o valor dela; todas as listas vazias removem o rateio. Exige 115.21 (Ratear). 409 se o registro estiver cancelado, reprovado, baixado ou faturado; 422 com a lista em <code>erros</code>.` */
    rateioCompra.salvar(req, res);
});
router.get('/:id/observacoes', verificarjwt, (req, res) => acoes.observacoes(req, res));
router.post('/:id/observacoes', verificarjwt, (req, res) => acoes.incluirObservacao(req, res));
router.delete('/:id/observacoes/:obs', verificarjwt, (req, res) => acoes.excluirObservacao(req, res));
router.get('/:id/dados', verificarjwt, (req, res) => acoes.dados(req, res));
router.put('/:id/dados', verificarjwt, (req, res) => acoes.gravarDados(req, res));
router.post('/:id/finalizar', verificarjwt, (req, res) => acoes.finalizar(req, res));
router.post('/:id/duplicar', verificarjwt, (req, res) => acoes.duplicar(req, res));
router.post('/:id/cancelar', verificarjwt, (req, res) => acoes.cancelar(req, res));
router.post('/:id/baixar', verificarjwt, (req, res) => acoes.baixar(req, res));
router.post('/:id/reabrir', verificarjwt, (req, res) => acoes.reabrir(req, res));
router.put('/:id/status', verificarjwt, (req, res) => acoes.alterarStatus(req, res));
router.post('/:id/destacar', verificarjwt, (req, res) => acoes.destacar(req, res));
router.get('/:id/custos', verificarjwt, (req, res) => acoes.custos(req, res));

/* Anexos e envio por e-mail ao fornecedor (controllers/compra/orcamento_compra_anexos.js) */
const arquivos = require('../../controllers/compra/orcamento_compra_anexos');
router.get('/:id/anexos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Anexos do orçamento/pedido de compra (tabelas anexo e anexo_pedido_compra do desktop), sem o conteúdo, com os limites e se o usuário pode alterar. Exige 027.01 (orçamento) ou 028.01 (pedido).` */
    arquivos.listar(req, res);
});
router.post('/:id/anexos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui anexos: corpo <code>{ "arquivos": [{ "nome": "proposta.pdf", "descricao": "Proposta", "conteudo": "base64" }] }</code> (PDF, JPG, PNG, Word, Excel ou texto; até 5 por vez, 10 MB cada e 20 por registro). Exige 027.03 (orçamento) ou 028.14 (pedido). 409 no registro cancelado.` */
    arquivos.incluir(req, res);
});
router.get('/:id/anexos/:anexo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Conteúdo do anexo (<code>?baixar=1</code> para download). Exige 027.01 (orçamento) ou 028.01 (pedido).` */
    arquivos.abrir(req, res);
});
router.delete('/:id/anexos/:anexo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Remove o anexo do orçamento/pedido de compra. Exige 027.03 (orçamento) ou 028.14 (pedido).` */
    arquivos.remover(req, res);
});
router.get('/:id/email', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados para enviar o orçamento/pedido ao fornecedor: destinatário sugerido (o e-mail do cadastro ou, na compra automática, o próprio dela), assunto, mensagem, conta que envia, para quem vão as respostas (comprador), avisos e anexos. <code>sem_conta</code> traz o caminho da configuração quando a empresa não tem conta de e-mail. Exige 027.06 (orçamento) ou 028.04 (pedido).` */
    arquivos.dadosEmail(req, res);
});
router.post('/:id/email', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Envia o orçamento/pedido ao fornecedor: corpo <code>{ "para": "a@b.com", "cc": "", "mensagem": "...", "pdf": { "nome": "pedido-de-compra-10", "conteudo": "base64" }, "anexos": [1, 2] }</code> (até 5 destinatários e 5 em cópia; anexos = códigos dos anexos do registro; 18 MB no total). Sai pela conta de orçamentos da empresa ou, sem ela, pela de notas, com resposta para o comprador, e fica nas observações e no histórico. Exige 027.06 (orçamento) ou 028.04 (pedido). 422 sem conta configurada; 502 se o servidor de e-mail recusar.` */
    arquivos.enviarEmail(req, res);
});

module.exports = router;
