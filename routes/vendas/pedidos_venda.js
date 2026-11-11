var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var pedidos = require("../../controllers/vendas/pedido_venda");

/* Vendas > Orçamentos, Ordens de serviço e Pedidos do SAX Web (cad_orca). A rota antiga /pedido continua para o aplicativo. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista orçamentos, ordens de serviço ou pedidos de venda conforme <code>tela</code>: <code>orcamentos</code> (tipo 1/2 em aberto, reprovados ou cancelados sem data do pedido; exige 017.03), <code>os</code> (tipo 3 na mesma fase; exige 017.04) ou <code>pedidos</code> (aprovados em diante, origem orçamento ou OS; exige 019.03 e/ou 019.04, e <code>origem</code>=orcamento|os filtra). Filtros: <code>situacao</code> (lista ou <code>todas</code>; padrão EA, ou AI,AP,FP em pedidos), <code>filial</code>, <code>vendedor</code>, <code>cliente</code>, <code>status</code> (lista), <code>data_tipo</code> (cadastro, pedido ou entrega) com <code>data_inicio</code>/<code>data_fim</code>, <code>texto</code> (cliente, documento, vendedor, número, identificação interna ou código externo), <code>ordem</code> (JSON [{campo, ordem}]: codigo, data_cadastro, data_pedido, previsao_entrega, cliente, vendedor, total_geral, situacao, status, empresa), <code>offset</code>, <code>limit</code> (até 100; -1 = todos, para exportação). Sem 017.13/019.09, só os registros em que o usuário é vendedor ou técnico. Devolve <code>total</code>, <code>valor_total</code> e as <code>permissoes</code> das ações.` */
    pedidos.index(req, res);
});

router.get('/filtros/:tela', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Catálogo do filtro avançado da tela (<code>orcamentos</code>, <code>os</code> ou <code>pedidos</code>): campos com operadores, opções das listas e filtros prontos. A listagem aceita o filtro em <code>avancado</code> (JSON; 422 se inválido), <code>somente_total=1</code> para a contagem e <code>colunas=a,b,c</code> (catálogo em GET /grid_preferencia/vendas_<tela>).` */
    require('../../controllers/vendas/pedido_venda_filtros').catalogo(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui orçamento (tipo 1) ou ordem de serviço (<code>tipo</code>=3) com <code>produtos</code>, <code>servicos</code> e <code>parcelas</code>, numa transação. Exige 017.05; com <code>finalizar</code>=true já grava aprovado (pedido) e exige 017.11. Usuário = o logado; totais recalculados (desconto geral rateado nos itens, como o desktop) e parcelas conferidas com o total (422 com a lista dos problemas). Endereço de entrega copiado do cliente. <b>Impostos calculados pela API</b> (serviço de tributação, na mesma transação; os impostos do corpo são ignorados) e gravados em cad_orca, pro_orca, ser_orca e pro_orca_ibscbs/ser_orca_ibscbs; TOTAL_GERAL pela fórmula do desktop (com ICMS ST, FCP-ST, ICMS recolhido e retenções). Campos fiscais: <code>transacao</code> (código; com a transação padrão da empresa preenchida vale ela — GET /pedidos_venda/transacoes), <code>consumidor_final</code> (S/N; sem ele, o do cliente), <code>indicador_presenca</code> (código da NF-e 0–5 ou 9; gravado no índice do desktop), <code>tributos</code> (N = caixa "Tributos" desmarcada: ICMS, IPI, PIS/COFINS, ISS e retenções zerados; IBS/CBS pela regra), <code>subtr_irff</code>/<code>subtr_inss</code>/<code>subtr_issqn</code>/<code>subtr_csll</code>. Transação obrigatória para finalizar. A resposta traz <code>avisos_impostos</code>.` */
    require('../../controllers/vendas/pedido_venda_gravacao').criar(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera um registro. Em aberto (EA, 017.06): cabeçalho, itens (por sequência, sem perder o separado/faturado), serviços e parcelas — lista ausente no corpo fica como está; <code>finalizar</code>=true aprova (017.11). Pedido aprovado (AI/AP, 019.05): só dados gerais (contato, previsão de entrega, observações, frete/transportadora, volumes e veículo), <b>sem recalcular os impostos</b> (trocar o frete devolve <code>aviso</code>). Demais situações: 409. Em aberto, os impostos são recalculados como no POST (a transação gravada é mantida; com a transação padrão da empresa vazia, <code>transacao</code> pode trocá-la).` */
    require('../../controllers/vendas/pedido_venda_gravacao').alterar(req, res);
});

router.get('/transacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Campo Transação do orçamento/pedido/OS (SAX Web e aplicativo) da empresa <code>filial</code>: <code>parametro</code> (transação padrão de Empresas > Parâmetros da empresa > Vendas; preenchido = a tela esconde o campo e vale ela) e <code>transacoes</code> (saída para cliente, ativas, de venda/outras saídas/transferência, liberadas ao vendedor em transacoes_vendedor como o desktop; supervisor vê todas). 404 para empresa não liberada ao usuário.` */
	require('../../controllers/vendas/pedido_venda_transacoes').listar(req, res);
});

/* Prévia e "Mais ações" das listagens (controllers/vendas/pedido_venda_acoes.js) */
const acoes = require('../../controllers/vendas/pedido_venda_acoes');
router.get('/parametros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Regras dos parâmetros do sistema usadas pelas telas de vendas: <code>motivo_exclusao_reprovacao</code> e <code>motivo_minimo</code> (MOTIVO_EXCLUIR_REPROVAR_ORC), <code>duplicar_desabilitado</code> (DESABILITAR_DUPLICAR_ORCA) e <code>visibilidade</code> (PERMISSAO_FILIAL_SETOR).` */
	acoes.parametros(req, res);
});
router.get('/:id/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Prévia da listagem: cliente, vendedor, situação e status, valores, principais itens e serviços, parcelas, entrega e observações. Mesma permissão de consulta do registro; 404 para empresa/setor não liberado.` */
	acoes.resumo(req, res);
});
router.get('/:id/observacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Observações (obs_orc) e históricos (hist_orc) do registro. Exige 017.20 (orçamento/OS) ou 019.15 (pedido).` */
	acoes.observacoes(req, res);
});
router.post('/:id/observacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Inclui uma observação { texto } (até 600 caracteres). Exige 017.24 (orçamento/OS) ou 019.21 (pedido).` */
	acoes.incluirObservacao(req, res);
});
router.get('/:id/historico_status', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Trocas de status do registro (cad_orca_status e log_status), mais recentes primeiro.` */
	acoes.historicoStatus(req, res);
});
router.post('/:id/duplicar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Duplica o registro como orçamento/OS em aberto (itens, parcelas, vendedores). Exige 017.12; 409 com DESABILITAR_DUPLICAR_ORCA = S.` */
	acoes.duplicar(req, res);
});
router.put('/:id/vendedor', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Troca o vendedor { vendedor } em cad_orca, vend_orca e comis_orca (onde era o anterior). Exige 019.37.` */
	acoes.alterarVendedor(req, res);
});
router.post('/:id/baixar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Baixa manual do pedido (AI/AP/FP -> BM): separação volta a N, grava data/hora da baixa e libera os lotes/séries reservados. Exige 019.12.` */
	acoes.baixar(req, res);
});
router.post('/:id/email', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Envia o resumo do registro por e-mail { email } (sem e-mail, o do cliente), pelo serviço de e-mail da API. 502 se o envio falhar.` */
	acoes.email(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Registro com cliente, entrega, produtos, serviços, parcelas, observações, histórico de status (log_status), se já tem algo faturado ou separado e as permissões do usuário. Exige a permissão de consulta da tela em que o registro aparece.` */
    pedidos.read(req, res);
});

router.post('/:id/aprovar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Aprova um orçamento ou OS em aberto (EA -> AI): grava a data/hora do pedido e da aprovação, como o desktop. Precisa ter produtos ou serviços. Exige 017.11 (Finalizar).` */
    pedidos.aprovar(req, res);
});

router.post('/:id/reprovar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Reprova um orçamento ou OS em aberto (EA -> RE). <code>motivo</code> obrigatório, gravado nas observações (obs_orc). Exige 017.10.` */
    pedidos.reprovar(req, res);
});

router.post('/:id/estornar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna um pedido aprovado (AI/AP -> EA) que não tenha nada faturado. <code>motivo</code> obrigatório ("Motivo do estorno : ..." em obs_orc, como o desktop). Exige 019.06 e, se já houve separação, 019.31.` */
    pedidos.estornar(req, res);
});

router.post('/:id/cancelar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cancela um pedido aprovado (AI/AP -> CA) sem nada faturado nem separado; grava a data do cancelamento. <code>motivo</code> obrigatório. Exige 019.25.` */
    pedidos.cancelar(req, res);
});

router.put('/:id/status', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Troca só o status (<code>status</code> = código de cad_status, usado em orçamentos ou pedidos conforme a fase) e registra em log_status. Exige 017.53.` */
    pedidos.status(req, res);
});

router.delete('/:ids', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui orçamentos/OS em aberto ou reprovados (lista separada por vírgula), com produtos, serviços, parcelas e observações. Tudo ou nada: se algum não puder (pedido, faturado, separado ou ligado a outro cadastro), nenhum é excluído e a resposta 409 traz <code>bloqueados</code> [{codigo, motivo}]. Exige 017.07.` */
    pedidos.excluir(req, res);
});

module.exports = router;
