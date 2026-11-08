var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var solicitacoes = require("../../controllers/compra/solicitacao_compra");
var acoes = require("../../controllers/compra/solicitacao_compra_acoes");
var filtros = require("../../controllers/compra/solicitacao_compra_filtros");
var servicos = require("../../controllers/compra/solicitacao_servico");

/* Compras > Solicitações de compra (343): produtos na tabela principal.solic_compra do SAX desktop (VENDAS/SolicCompra.pas) e
   serviços na tabela só da web principal.solic_servico. Chaves tipadas nas ações em lote: "P-123" (produto) e "S-12" (serviço).
   Controllers: solicitacao_compra.js (listagem unificada, leitura, cadastro), solicitacao_servico.js (serviço: leitura, alteração,
   anexos, associação ao cadastro, prévia) e solicitacao_compra_acoes.js (situação, exclusão, prévia, para a cotação). */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as solicitações de compra. Produtos e serviços juntos (cada linha com <code>tipo</code> P|S e <code>chave</code> P-1|S-1). Filtros: <code>tipo</code> (P, S ou todos), <code>servico</code>, <code>situacao</code> (W, A, R, lista ou <code>todas</code>; padrão W), <code>filial</code>, <code>solicitante</code>, <code>produto</code>, <code>em_cotacao</code> (S|N), <code>data_inicio</code>/<code>data_fim</code> (data da solicitação), <code>texto</code> (número, produto, referência, solicitante, observação, cotação), <code>avancado</code>, <code>colunas</code>, <code>somente_total=1</code>, <code>ordem</code>, <code>offset</code>, <code>limit</code> (até 100; -1 = todas). Só empresas liberadas ao usuário. Exige 343.01.` */
    solicitacoes.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => filtros.catalogo(req, res));
router.get('/padroes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Empresa do login, empresas liberadas, o usuário como solicitante e as permissões da tela. Exige 343.01.` */
    solicitacoes.padroes(req, res);
});
router.get('/aguardando', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Outras solicitações aguardando dos <code>produtos</code> (1,2,3), menos <code>excluir</code>, e dos <code>servicos</code>, menos <code>excluir_servico</code> (devolvidas em <code>servicos</code>) — aviso sem bloqueio no cadastro. Exige 343.01.` */
    solicitacoes.aguardando(req, res);
});
router.post('/situacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Muda a situação de <code>{ codigos: ['P-1', 'S-2'], situacao: A|R|W, motivo }</code>: atender/rejeitar só aguardando (motivo obrigatório ao rejeitar); voltar para aguardando só sem cotação ligada. Tudo ou nada (409 com <code>impedidas</code>). Avisa o solicitante no sino. Exige 343.06.` */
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
    /* #swagger.description = `Inclui solicitações aguardando: <code>{ filial, solicitante, itens: [{ tipo: 'P', produto, quantidade, data_expec_receb, observacao } | { tipo: 'S', servico (ou descricao_livre), quantidade, unidade, escopo, local_execucao, setor, centro_custo, data_desejada, observacao, anexos_novos: [{ nome, conteudo (base64), enviar_fornecedor }] }] }</code> — cada item vira uma solicitação (serviço com escopo de no mínimo 20 caracteres; anexos até 5 de 5 MB). Observação obrigatória; solicitante diferente do usuário exige 343.07. Exige 343.02. 422 com a lista de problemas.` */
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

router.get('/:id', verificarjwt, (req, res) => solicitacoes.read(req, res));
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Altera <code>{ filial, solicitante, produto, quantidade, data_expec_receb, observacao }</code>. Só aguardando e sem cotação (409). Exige 343.03.` */
    solicitacoes.alterar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => acoes.excluir(req, res));
router.get('/:id/resumo', verificarjwt, (req, res) => acoes.resumo(req, res));

module.exports = router;
