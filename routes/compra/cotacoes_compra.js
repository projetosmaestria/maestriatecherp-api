var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cotacoes = require("../../controllers/compra/cotacao_compra");
var acoes = require("../../controllers/compra/cotacao_compra_acoes");
var link = require("../../controllers/compra/cotacao_compra_link");
var semCadastro = require("../../controllers/compra/cotacao_sem_cadastro");

/* Compras > Cotações (029 - Cotação): tabelas cad_cota, pro_cota, ser_cota, for_cota e valor_cota do SAX desktop e as da web
   (scripts_banco/script_cotacao_compra.sql). Controllers: cotacao_compra.js (listagem, leitura, cadastro) e cotacao_compra_acoes.js. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as cotações de compra. Filtros: <code>situacao</code> (EA, AP, RE, lista ou <code>todas</code>, o padrão), <code>etapa</code> (com EA: <code>aguardando</code> ou <code>respondidas</code>), <code>filial</code>, <code>comprador</code>, <code>fornecedor</code>, <code>produto</code>, <code>data_inicio</code>/<code>data_fim</code> (cadastro), <code>texto</code> (número, comprador, fornecedor, produto, observação), <code>avancado</code> (filtro avançado), <code>colunas</code>, <code>somente_total=1</code>, <code>ordem</code>, <code>offset</code>, <code>limit</code> (até 100; -1 = todas). Empresas liberadas ao usuário; cotações sem empresa aparecem para todos. Exige 029.01.` */
    cotacoes.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => cotacoes.filtros(req, res));
router.get('/padroes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Sugestões para uma cotação nova (empresa, comprador, setor, centro de custo, prazo para resposta) e os parâmetros da tela (casas decimais de compras, tipo de recebimento padrão, prazo padrão, validade do link, mensagem padrão). Exige 029.01.` */
    cotacoes.padroes(req, res);
});
router.get('/solicitacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Solicitações de compra aguardando (W) da empresa (<code>filial</code>), sem cotação ou desta <code>cotacao</code>. Exige 029.01.` */
    cotacoes.solicitacoes(req, res);
});
router.get('/sugestao_fornecedores', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Fornecedores ativos que já venderam os <code>produtos</code> (1,2,3), menos os de <code>excluir</code>, pelos fornecedores do produto e pelos orçamentos/pedidos dos últimos 2 anos. Exige 029.01.` */
    cotacoes.sugestaoFornecedores(req, res);
});
router.post('/excluir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Exclui as cotações <code>{ codigos: [..] }</code>, tudo ou nada: só em aberto ou canceladas e sem orçamento gerado (409 com as que impedem). Exige 029.04.` */
    acoes.excluirVarias(req, res);
});
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Inclui uma cotação em aberto: <code>filial, comprador, setor, centro_custo, prazo_resposta (AAAA-MM-DD HH:MM), mensagem_fornecedor, observacoes, itens: [{ produto, quantidade, data_previsao, solicitacao }], fornecedores: [{ fornecedor }]</code>. Exige 029.02. 422 com a lista de problemas.` */
    cotacoes.criar(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Cotação completa: cabeçalho, itens, serviços (só leitura), fornecedores com a resposta e o lugar do link, ofertas (preço × fornecedor), mapa comparativo e orçamentos gerados. Exige 029.01; 404 se for de empresa não liberada.` */
    cotacoes.read(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Altera a cotação em aberto (mesmo corpo da inclusão); preços e respostas dos pares produto × fornecedor que continuam são mantidos. Exige 029.03; 409 se não estiver em aberto.` */
    cotacoes.alterar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => acoes.excluir(req, res));
router.get('/:id/resumo', verificarjwt, (req, res) => acoes.resumo(req, res));
router.put('/:id/respostas/:fornecedor', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Resposta do fornecedor digitada pelo comprador: <code>contato_nome, prazos_dias (30/60/90), condicao_pagamento, tipo_frete (C|F), valor_frete, validade_proposta, prazo_entrega_dias, observacao, recusou, motivo_recusa, itens: [{ produto, preco, desconto (R$ por unidade), perc_ipi, prazo_entrega_dias, marca, codigo_fornecedor, observacao, disponivel (S|N) }]</code>. O preço e o desconto também vão para valor_cota. Exige 029.03.` */
    acoes.gravarResposta(req, res);
});
router.put('/:id/vencedores', verificarjwt, (req, res) => acoes.vencedores(req, res));
router.post('/:id/marcar_menores', verificarjwt, (req, res) => acoes.marcarMenores(req, res));
router.post('/:id/gerar_orcamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Gera um orçamento de compra em aberto por fornecedor vencedor (todos ou <code>fornecedores: [..]</code>), pelo mesmo caminho do cadastro de orçamentos, com as parcelas pelos prazos informados ou 1 parcela no <code>tipo_recebimento</code> (padrão: o da empresa). Tudo ou nada (422 com os problemas). Exige 029.03 e 027.02.` */
    acoes.gerarOrcamentos(req, res);
});
router.post('/:id/link/:fornecedor', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Gera o link do fornecedor para responder sem login (um novo invalida o anterior). Devolve o token (<code>link.codigo</code>) uma única vez (o banco guarda o SHA-256) — o front o cifra com o CNPJ e monta a URL —, a validade (prazo para resposta, com teto em cotacao_validade_link_dias), a mensagem padrão preenchida (o marcador {link} fica para o front) e o celular para o WhatsApp. Exige 029.03; 409 se a cotação não estiver em aberto, o prazo tiver passado ou o fornecedor já tiver orçamento.` */
    link.gerar(req, res);
});
router.post('/:id/link/:fornecedor/envio', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Registra o envio do link <code>{ canal: W (WhatsApp) | C (copiado) | E (e-mail pelo mailto), para }</code>. Exige 029.03.` */
    link.envio(req, res);
});
router.post('/:id/link/:fornecedor/email', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Envia o link <code>{ link, para }</code> por e-mail pelo SMTP da empresa da cotação (o da NF-e), com cópia para o comprador. Sem SMTP: 422 com <code>sem_smtp</code>, assunto e corpo para o mailto. Exige 029.03.` */
    link.email(req, res);
});
router.post('/:id/link/:fornecedor/whatsapp', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Envia o link <code>{ link, para }</code> por WhatsApp pelo XKEYchat da empresa da cotação (fila de envios, origem cotação; o atendente é o do comprador). Sem o XKEYchat ativo: 409 com <code>sem_xkeychat</code> (o front abre o WhatsApp Web). Fornecedor sem celular válido: 422. Exige 029.03.` */
    link.whatsapp(req, res);
});
router.post('/:id/link/:fornecedor/revogar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Revoga o link do fornecedor (o fornecedor passa a ver "link inválido"). Exige 029.03.` */
    link.revogar(req, res);
});
// Itens sem cadastro (produto/serviço que ainda não existe no cadastro): docs/compras/item_sem_cadastro.md
router.get('/:id/itens_sem_cadastro/:item/sugestao_cadastro', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Dados pré-preenchidos do cadastro rápido do item sem cadastro pela oferta escolhida (produto: corpo do POST /produto com descrição, informação, grupo, marca, unidade e o fornecedor com o código dele; serviço: descrição e grupo), a oferta, os campos que faltam (<code>faltam</code>) e as permissões. Exige 029.01.` */
    semCadastro.sugestaoCadastro(req, res);
});
router.post('/:id/itens_sem_cadastro/:item/cadastrar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Cadastra o produto (corpo do POST /produto; o que faltar vem da sugestão) ou o serviço (descricao, grupo, marca, modelo) pelo mesmo caminho do cadastro e leva o item para a cotação (solicitações, pro_cota/ser_cota, valor_cota com a escolha). Exige 029.03 e 009.02 (produto) ou 013.02 (serviço). 422 com os problemas do cadastro; 409 com <code>confirmar</code> (repetidos).` */
    semCadastro.cadastrar(req, res);
});
router.post('/:id/itens_sem_cadastro/:item/associar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Associa o item sem cadastro a um produto <code>{ produto }</code> ou serviço <code>{ servico }</code> já cadastrado (ativo, sem grade, que ainda não está na cotação) e leva o item para a cotação com as ofertas e a escolha. Exige 029.03.` */
    semCadastro.associar(req, res);
});
router.post('/:id/itens_sem_cadastro/:item/anexos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Anexa um arquivo do comprador ao item sem cadastro <code>{ nome, conteudo (base64), enviar_fornecedor (S|N, padrão S) }</code>: PDF, imagem, Word, Excel ou texto até 5 MB, 5 por item. Exige 029.03.` */
    semCadastro.enviarAnexo(req, res);
});
router.get('/:id/itens_sem_cadastro/:item/anexos/:anexo', verificarjwt, (req, res) => semCadastro.baixarAnexo(req, res));
router.delete('/:id/itens_sem_cadastro/:item/anexos/:anexo', verificarjwt, (req, res) => semCadastro.excluirAnexo(req, res));
router.post('/:id/reabrir', verificarjwt, (req, res) => acoes.reabrir(req, res));
router.post('/:id/cancelar', verificarjwt, (req, res) => acoes.cancelar(req, res));
router.post('/:id/duplicar', verificarjwt, (req, res) => acoes.duplicar(req, res));

module.exports = router;
