var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var conciliacao_marketplace = require("../../controllers/financeiro/conciliacao_marketplace");

/* GET Contas do marketplace conectadas */
router.get('/contas', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Contas do Mercado Livre / Mercado Pago e lojas da Shopee (campo plataforma) das empresas liberadas para o usuário. Os acessos nunca são devolvidos. conexao_disponivel (Mercado Livre) e conexao_shopee indicam se o servidor tem o aplicativo da Xkey configurado. Permissão 465.01 ou 465.04.` */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Só as contas desta empresa/filial.', example: 1 } */
        /* #swagger.parameters['desconectadas'] = { in: 'query', type: 'string', description: 'Envie 1 para incluir as desconectadas.', example: '1' } */
    conciliacao_marketplace.listar(req, res);
});

/* POST Iniciar a conexão de uma conta */
router.post('/contas/conectar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Monta o endereço de autorização para o navegador abrir: Mercado Livre (OAuth com PKCE) ou Shopee (plataforma: SHOPEE, link assinado da Shopee Open Platform), com state assinado válido por 15 minutos. A conta é gravada no retorno. Marketplace inválido: 422. Sem o aplicativo configurado no servidor: 503. Permissão 465.04.` */
        /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, plataforma: 'SHOPEE', apelido: 'Loja principal', retorno: 'https://saxweb.exemplo.com.br/financial/marketplace_reconciliation' } } */
    conciliacao_marketplace.conectar(req, res);
});

/* ---------- Etapa 2: conta cadastrada à mão, arquivo, vendas, baixa, avulsos, estorno ---------- */
var etapa2 = require("../../controllers/financeiro/conciliacao_marketplace_conciliacao");

router.post('/contas', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cadastra à mão uma conta do Mercado Livre (sem OAuth: os movimentos vêm do arquivo importado). Corpo: empresa, numero (o do nome do arquivo reserve-release-<número>), apelido, conta_movimento (Mercado Pago), conta_saque, fornecedor, tipo_pagamento, tolerancia. A mesma conta em outra empresa: 409. Campos: 422. Permissão 465.04.` */
        /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, numero: '1234567890', apelido: 'Loja principal', conta_movimento: 7, conta_saque: 2, fornecedor: 15, tipo_pagamento: 3, tolerancia: '0.05' } } */
    etapa2.salvarConta(req, res);
});
router.put('/contas/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera a conta (os mesmos campos do cadastro; número e empresa só sem movimentos importados) e reativa a inativa. Permissão 465.04.` */
    etapa2.salvarConta(req, res);
});
router.get('/contas/:id/parametros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Plano financeiro, centro de custo, fornecedor e tipo de pagamento padrão de cada tipo (tarifa, frete, parcelamento, impostos, venda do Full, cobrança, crédito sem referência, devolução, outros). Fornecedor e tipo de pagamento vazios caem nos da conta. Permissão 465.01 ou 465.04.` */
    etapa2.parametros(req, res);
});
router.put('/contas/:id/parametros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Grava os parâmetros por tipo da conta. Corpo: tipos: { comissao: { plano, centro, fornecedor, tipo_pagamento }, ... }. Códigos inexistentes: 422. Registrado no log de auditoria. Permissão 465.04.` */
    etapa2.salvarParametros(req, res);
});
router.post('/contas/:id/importar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Importa o relatório de liberações do Mercado Pago (CSV/XLSX, cabeçalho em inglês ou em português do painel). Corpo: nome, conteudo (base64), confirmar_outra_conta. Confere saldo inicial + créditos − débitos com o saldo final; o mesmo arquivo ou movimento não entra duas vezes. Arquivo de outra conta (pelo nome) ou de outro layout no mesmo período: 409. Arquivo ilegível: 422. Permissão 465.02.` */
    etapa2.importar(req, res);
});
router.post('/contas/:id/sincronizar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Busca na Shopee os repasses da loja liberados no período (pedidos, comissão, taxas, frete, desconto Pix e devolução) e o extrato da carteira (saques e ajustes) e grava os movimentos que ainda não existem, para a conciliação. Corpo: data_inicial e data_final (AAAA-MM-DD; padrão: últimos 7 dias; no máximo 92 dias). Conta que não é da Shopee ou loja desconectada: 409. Datas inválidas: 422. Recusa da Shopee: 409 (conectar de novo) ou 502. Permissão 465.02.` */
        /* #swagger.parameters['body'] = { in: 'body', schema: { data_inicial: '2026-12-01', data_final: '2026-12-15' } } */
    conciliacao_marketplace.sincronizar(req, res);
});
router.get('/contas/:id/arquivos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Arquivos importados da conta (período, saldos, conferência). Permissão 465.01.` */
    etapa2.arquivos(req, res);
});
router.get('/contas/:id/vendas', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vendas (movimentos agrupados pelo pedido do Mercado Livre) liberadas no período, com a situação (Conciliável, Diferença de valor, Sem pedido no SAX, Devolvida, Devolução parcial, Já baixada, Verificar no SAX, Outros créditos/débitos, Conciliada, Ignorada), o pedido, os títulos, as despesas e as ações possíveis; totais por situação e conferência dos arquivos. Com o parâmetro do sistema REGRAS_COMISSAO_MARKETPLACE = S (conferir_comissoes: true), cada venda com pedido traz <b>comissoes</b> { difere, itens: [{ tipo, rotulo, relatorio, calculado, diferenca, sem_lancamento, difere }] }: as tarifas do relatório comparadas com a comissão do pedido (só aviso). Permissão 465.01.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', example: '2026-10-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', example: '2026-10-31' } */
    etapa2.vendas(req, res);
});
router.post('/contas/:id/baixar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Baixa as vendas conciliáveis num lote (tudo ou nada): título pelo bruto + desconto na data de liberação, na conta do Mercado Pago; tarifa, frete, parcelamento e impostos como títulos a pagar já baixados. Venda em outra situação ou parâmetros faltando: 409 com a lista. Corpo: vendas [chaves]. Permissão 465.02.` */
    etapa2.baixar(req, res);
});
router.post('/contas/:id/devolucao', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Concilia as vendas devolvidas com líquido zero num lote (tudo ou nada): lança na conta do Mercado Pago as linhas do extrato — crédito da venda (plano Venda), crédito do reembolso das tarifas (plano de cada tarifa) e débito da devolução ao comprador (título a pagar baixado, plano Devolução) — e grava o pedido do SAX nos movimentos; não baixa título (título em aberto volta em avisos). Outra situação ou parâmetros faltando: 409 com a lista. Corpo: vendas [chaves]. Permissão 465.02.` */
    etapa2.devolucao(req, res);
});
router.post('/contas/:id/avulso', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lança o líquido pendente das vendas/linhas escolhidas: crédito como receita (plano, centro), débito como título a pagar já baixado (fornecedor, plano, centro, tipo de pagamento) ou saque como transferência (transferir). Corpo: vendas, plano, centro, fornecedor, tipo_pagamento, transferir, historico. Permissão 465.02.` */
    etapa2.avulso(req, res);
});
router.put('/contas/:id/vinculo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vincula a venda a títulos a receber em aberto da empresa da conta (titulos vazio desfaz). Corpo: venda, titulos [códigos]. Permissão 465.02.` */
    etapa2.vincular(req, res);
});
router.put('/contas/:id/diferenca', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Aceita (ou desfaz) a diferença de valor da venda: a baixa leva a diferença como desconto (faltou) ou acréscimo (sobrou). Corpo: venda, aceitar. Permissão 465.02.` */
    etapa2.diferenca(req, res);
});
router.post('/contas/:id/ignorar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Marca as vendas como tratadas/ignoradas (motivo obrigatório) ou volta a considerá-las (voltar). Corpo: vendas, motivo, voltar. Permissão 465.02.` */
    etapa2.ignorar(req, res);
});
router.get('/contas/:id/titulos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Títulos a receber em aberto da empresa da conta (fora de agrupamento e de venda no cartão), para o vínculo manual. Busca por documento, cliente, código ou valor (texto, offset, limit). Permissão 465.02.` */
    etapa2.titulos(req, res);
});
router.get('/contas/:id/lotes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lotes gravados pela web para a conta (vendas, créditos, débitos, estorno). Permissão 465.01.` */
    etapa2.lotes(req, res);
});
router.get('/contas/:id/lotes/:lote', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lançamentos do lote (baixas, títulos gerados, despesas, receitas e transferências). Permissão 465.01.` */
    etapa2.lote(req, res);
});
router.get('/contas/:id/lotes/:lote/historico', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Histórico do lote (gravação e estornos), paginado por offset e limit. 404 para lote de outra conta. Permissões 465.01 e 065.01.` */
    etapa2.historicoLote(req, res);
});
router.get('/contas/:id/vendas/:venda/historico', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Histórico da venda (chave devolvida em /contas/:id/vendas): decisões (vínculo, diferença aceita, ignorar) e lotes em que entrou, paginado por offset e limit. Permissões 465.01 e 065.01.` */
    etapa2.historicoVenda(req, res);
});
router.post('/contas/:id/lotes/:lote/estornar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Estorna o lote inteiro ou só uma venda dele (corpo: venda): estorna as baixas pelo serviço único (devolve desconto/acréscimo), exclui títulos gerados, títulos a pagar das despesas e lançamentos avulsos; os movimentos voltam a pendentes. Tudo ou nada; título com baixa conciliada em outro lugar ou caixa encerrado: 409. Permissão 465.03.` */
    etapa2.estornar(req, res);
});

/* DELETE Desconectar uma conta */
router.delete('/contas/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Desconecta a conta: apaga os acessos gravados e marca como desconectada (os movimentos já trazidos ficam). Permissão 465.04.` */
    conciliacao_marketplace.desconectar(req, res);
});

/* GET Retorno do OAuth do Mercado Livre (público) */
router.get('/mercado_livre/retorno', (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.description = `URL de retorno cadastrada na aplicação da Xkey no Mercado Livre. Pública: a empresa, o usuário e a instalação vêm no state assinado. Encaminha para a instalação certa (MARKETPLACE_INSTALACOES) e mostra uma página ou volta à tela informada ao conectar.` */
    conciliacao_marketplace.retornoMercadoLivre(req, res);
});

/* GET Retorno da autorização da loja da Shopee (público) */
router.get('/shopee/retorno', (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.description = `Endereço de retorno do aplicativo da Xkey na Shopee Open Platform (SHOPEE_REDIRECT_URI). Público: a empresa, o usuário e a instalação vêm no state assinado; a Shopee acrescenta code e shop_id. Encaminha para a instalação certa (MARKETPLACE_INSTALACOES) e mostra uma página ou volta à tela informada ao conectar.` */
    conciliacao_marketplace.retornoShopee(req, res);
});

module.exports = router;
