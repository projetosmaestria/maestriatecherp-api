var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var solicitacoes = require("../../controllers/compra/solicitacao_compra");
var acoes = require("../../controllers/compra/solicitacao_compra_acoes");
var filtros = require("../../controllers/compra/solicitacao_compra_filtros");
var servicos = require("../../controllers/compra/solicitacao_servico");
var vinculo = require("../../controllers/compra/solicitacao_compra_vinculo");
var semCadastro = require("../../controllers/compra/solicitacao_sem_cadastro");
var previsao = require("../../controllers/compra/solicitacao_previsao");

/* Compras > Solicitações de compra (343): produtos na tabela principal.solic_compra do SAX desktop (VENDAS/SolicCompra.pas) e
   serviços na tabela só da web principal.solic_servico. Chaves tipadas nas ações em lote: "P-123" (produto) e "S-12" (serviço).
   Controllers: solicitacao_compra.js (listagem unificada, leitura, cadastro), solicitacao_servico.js (serviço: leitura, alteração,
   anexos, associação ao cadastro, prévia) e solicitacao_compra_acoes.js (situação, exclusão, prévia, para a cotação). */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as solicitações de compra. Produtos e serviços juntos (cada linha com <code>tipo</code> P|S e <code>chave</code> P-1|S-1). Filtros: <code>tipo</code> (P, S ou todos), <code>servico</code>, <code>situacao</code> calculada (W aguardando, C em compra, A atendida, R rejeitada; lista, <code>pendentes</code> = W,C ou <code>todas</code>; padrão pendentes), <code>filial</code>, <code>solicitante</code>, <code>produto</code>, <code>em_cotacao</code> (S|N), <code>urgente=S</code> (data esperada anterior à prevista), <code>data_inicio</code>/<code>data_fim</code> (data da solicitação), <code>texto</code> (número, produto, referência, solicitante, observação, cotação), <code>avancado</code>, <code>colunas</code>, <code>somente_total=1</code>, <code>ordem</code>, <code>offset</code>, <code>limit</code> (até 100; -1 = todas). Visão por grupo: <code>agrupar=grupo</code> devolve os grupos (do produto ou do serviço) com as contagens por situação e <code>grupo</code> (ex.: <code>P:12</code>, <code>P:0</code> sem grupo, <code>S:3</code>) filtra as solicitações de um grupo. Cada linha traz <code>situacao_calculada</code>, <code>compra</code> (orçamento/pedido: número, tipo, situação, fornecedor, previsão de entrega, recebido X de Y), <code>atendimento</code> (nota e data) e os textos <code>linha_situacao</code>/<code>aviso_compra</code>, além de <code>data_prevista</code>, <code>urgente</code> e <code>justificativa_urgencia</code>. Só empresas liberadas ao usuário. Exige 343.01.` */
    solicitacoes.index(req, res);
});
// Aplicativo: as solicitações do próprio usuário (343.01 ou 343.02, decisão 11)
router.get('/minhas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Solicitações do usuário (SOLICITANTE = usuário do token), produtos e serviços, com a situação calculada: <code>situacao</code> (padrão <code>pendentes</code> = W,C; <code>todas</code>, A, R...), <code>tipo</code> P|S, <code>texto</code>, <code>offset</code>, <code>limit</code> (até 100), <code>ordem</code>. Mesmos campos da listagem (<code>situacao_calculada</code>, <code>compra</code>, <code>atendimento</code>, <code>linha_situacao</code>). Exige 343.01 ou 343.02.` */
    solicitacoes.minhas(req, res);
});
router.get('/minhas/:chave', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Uma solicitação do usuário pela chave (<code>P-123</code> ou <code>123</code> produto, <code>S-12</code> serviço): dados, situação calculada, <code>compra</code>, <code>faturamento</code> (notas de entrada: série-número, emissão, entrada, fornecedor, quantidade) e, no serviço, <code>anexos</code>. 404 se não for do usuário. Exige 343.01 ou 343.02.` */
    solicitacoes.minha(req, res);
});
router.get('/minhas/:chave/anexo/:anexo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Conteúdo de um anexo (foto, PDF...) de uma solicitação de serviço do usuário. Exige 343.01 ou 343.02.` */
    solicitacoes.minhaAnexo(req, res);
});
// Vínculo direto com orçamento/pedido, sem cotação (decisão 8): 343.03
router.get('/vinculo/candidatas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Orçamentos e pedidos em aberto (EA, AI, AP, FP) da empresa da solicitação <code>chave</code> (P-1 ou S-1) que têm o produto/serviço dela, das empresas e fornecedores liberados: <code>texto</code> (número, fornecedor, nº no fornecedor), <code>offset</code>, <code>limit</code>. Exige 343.03.` */
    vinculo.candidatas(req, res);
});
router.post('/vinculo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Vincula <code>{ chave: 'P-12' | 'S-3', orcamento }</code>: só aguardando, sem orçamento ativo, fora de cotação, mesma empresa, orçamento/pedido em aberto com o produto/serviço (409 com o motivo). A solicitação passa a "Em compra" (gravada A, como a cotação faz). Auditoria e aviso ao solicitante. Exige 343.03.` */
    vinculo.vincular(req, res);
});
router.post('/vinculo/desvincular', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Desfaz o vínculo direto de <code>{ chave }</code> e volta a solicitação para aguardando (o vínculo pela cotação se desfaz cancelando o orçamento/pedido). Não vale para a atendida pela nota (409). Exige 343.03.` */
    vinculo.desvincular(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => filtros.catalogo(req, res));
router.get('/padroes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Empresa do login, empresas liberadas (com as casas decimais da quantidade), o usuário como solicitante, a data de hoje e as permissões da tela (<code>novo</code>, <code>outro</code>...). Exige 343.01 ou 343.02 (quem só inclui também abre o formulário).` */
    solicitacoes.padroes(req, res);
});
// Data esperada automática (dias para compra: produto, grupo ou parâmetro da empresa)
router.get('/previsao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Data prevista da compra a partir de hoje, pelos dias (corridos) do produto, do grupo do produto ou do parâmetro da empresa, nesta ordem: <code>filial</code>, <code>produtos</code> (1,2,3) e <code>grupos</code> (0,5; para produto sem cadastro, 0 = sem grupo). Devolve <code>{ hoje, produtos: { 1: { dias, origem: produto|grupo|parametro, texto, data } }, grupos }</code>; sem nenhum prazo, <code>data</code> nula. Data esperada anterior à prevista é urgência e exige <code>justificativa_urgencia</code>. Exige 343.01 ou 343.02.` */
    previsao.previsao(req, res);
});
router.get('/aguardando', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Outras solicitações aguardando dos <code>produtos</code> (1,2,3), menos <code>excluir</code>, e dos <code>servicos</code>, menos <code>excluir_servico</code> (devolvidas em <code>servicos</code>) — aviso sem bloqueio no cadastro. Exige 343.01 ou 343.02.` */
    solicitacoes.aguardando(req, res);
});
router.post('/situacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Muda a situação de <code>{ codigos: ['P-1', 'S-2'], situacao: A|R|W, motivo }</code>: atender/rejeitar só aguardando e fora de compra (motivo obrigatório ao rejeitar); voltar para aguardando desfaz o vínculo com o orçamento/pedido cancelado, reprovado, baixado sem nota ou excluído (bloqueado em compra e na atendida pela nota). Tudo ou nada (409 com <code>impedidas</code>). Avisa o solicitante no sino. Exige 343.06.` */
    acoes.situacao(req, res);
});
router.post('/excluir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Exclui <code>{ codigos: ['P-1', 'S-2'] }</code>, tudo ou nada: só sem cotação ligada (409 com <code>impedidas</code>; o caminho é rejeitar). Exige 343.04.` */
    acoes.excluirVarias(req, res);
});
router.post('/para_cotacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Confere se <code>{ codigos }</code> podem ir para uma cotação nova (aguardando, sem cotação, sem grade, mesma empresa, um por produto; serviço associado ao cadastro). Devolve a empresa, <code>codigos</code> (produtos) e <code>servicos</code>. Exige 343.01 e 029.02.` */
    acoes.paraCotacao(req, res);
});
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Inclui solicitações aguardando: <code>{ filial, solicitante, itens: [{ tipo: 'P', produto, quantidade, data_expec_receb, justificativa_urgencia, observacao } | { tipo: 'S', servico (ou descricao_livre), quantidade, unidade, escopo, local_execucao, setor, centro_custo, data_desejada, observacao, anexos_novos: [{ nome, conteudo (base64), enviar_fornecedor }] }] }</code> — cada item vira uma solicitação (serviço com escopo de no mínimo 20 caracteres; anexos até 5 de 5 MB). Observação obrigatória. Data esperada anterior à prevista (<code>GET /solicitacoes_compra/previsao</code>) é urgência: <code>justificativa_urgencia</code> obrigatória (até 500 caracteres; 422 se vier vazia; se o campo não vier, a solicitação é aceita como urgente sem justificativa). Solicitante diferente do usuário exige 343.07. <code>retrabalho_id</code> (opcional) liga todas as solicitações da inclusão a um retrabalho (<code>GET /retrabalho/busca</code>): vazio ou nulo = sem retrabalho; 422 se não existir ou for de empresa não liberada. Exige 343.02. 422 com a lista de problemas.` */
    solicitacoes.criar(req, res);
});
// Serviços (solic_servico): antes de /:id
router.get('/servico/:id', verificarjwt, (req, res) => servicos.read(req, res));
router.put('/servico/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Altera a solicitação de serviço: <code>{ filial, solicitante, servico, descricao_livre, quantidade, unidade, escopo, local_execucao, setor, centro_custo, data_desejada, observacao, anexos_novos, anexos_remover: [ids], anexos_enviar: { id: 'S'|'N' } }</code>. Só aguardando e sem cotação (409). Exige 343.03.` */
    servicos.alterar(req, res);
});
router.delete('/servico/:id', verificarjwt, (req, res) => acoes.excluirServico(req, res));
router.get('/servico/:id/resumo', verificarjwt, (req, res) => servicos.resumo(req, res));
router.get('/servico/:id/anexo/:anexo', verificarjwt, (req, res) => servicos.anexo(req, res));
router.post('/servico/:id/associar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Associa a solicitação de serviço com descrição livre a um serviço do cadastro: <code>{ servico }</code>. Só aguardando e sem cotação. Avisa o solicitante. Exige 343.03.` */
    servicos.associar(req, res);
});
router.post('/servico/:id/cadastrar_servico', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Cadastra o serviço (<code>{ descricao, grupo, marca, modelo }</code>, regras do cadastro do desktop) e associa a solicitação a ele. Exige 343.03 e 013.02.` */
    servicos.cadastrarServico(req, res);
});
// Produto sem cadastro (solic_compra_sem_cadastro, chave "N-12"): docs/compras/item_sem_cadastro.md — antes de /:id
router.get('/sem_cadastro/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Solicitação de produto sem cadastro (N-12): descrição, unidade, grupo, especificação, link de referência, quantidade, anexos, cotação em que está e, depois do cadastro, <code>produto_cadastrado</code> e <code>solicitacao_compra</code> (a solicitação normal que seguiu). Exige 343.01.` */
    semCadastro.read(req, res);
});
router.put('/sem_cadastro/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Altera a solicitação de produto sem cadastro: <code>{ filial, solicitante, sem_cadastro: { descricao, unidade, grupo, especificacao, link_referencia }, quantidade, data_expec_receb, justificativa_urgencia, observacao, anexos_novos, anexos_remover: [ids], anexos_enviar: { id: 'S'|'N' } }</code>. Só aguardando, fora de cotação e sem produto (409). A data prevista é a da inclusão; trocar o grupo a recalcula. Exige 343.03.` */
    semCadastro.alterar(req, res);
});
router.delete('/sem_cadastro/:id', verificarjwt, (req, res) => acoes.excluirSemCadastro(req, res));
router.get('/sem_cadastro/:id/resumo', verificarjwt, (req, res) => semCadastro.resumo(req, res));
router.get('/sem_cadastro/:id/anexo/:anexo', verificarjwt, (req, res) => semCadastro.anexo(req, res));
router.post('/sem_cadastro/:id/associar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Associa a solicitação de produto sem cadastro (fora de cotação) a um produto que já existe <code>{ produto }</code>: cria a solicitação normal aguardando (o desktop passa a vê-la) e avisa o solicitante. Exige 343.03.` */
    semCadastro.associar(req, res);
});

router.get('/:id', verificarjwt, (req, res) => solicitacoes.read(req, res));
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Altera <code>{ filial, solicitante, produto, quantidade, data_expec_receb, justificativa_urgencia, observacao }</code>. Só aguardando e sem cotação (409). A data prevista é a da inclusão; trocar o produto a recalcula. Data esperada anterior a ela exige a justificativa (422). Exige 343.03.` */
    solicitacoes.alterar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => acoes.excluir(req, res));
router.get('/:id/resumo', verificarjwt, (req, res) => acoes.resumo(req, res));

module.exports = router;
