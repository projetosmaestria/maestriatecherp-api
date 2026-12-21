var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var conferencia = require('../../controllers/vendas/conferencia');

/*
 * Conferência do SAX Separação (Windows) pela API. Todas as rotas exigem login e a permissão 019.35 (Separar produtos
 * com Leitor); a empresa precisa estar liberada para o usuário. Headers opcionais: x-estacao (nome do computador) e
 * x-versao-app, gravados na sessão e nos logs. Erros: { codigo, message, ...dados }.
 */

router.get('/contexto', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Contexto da conferência para a empresa da estação (<code>empresa</code>): parâmetros da empresa (setor padrão, status de separação finalizada, estoque zerado, casas, carrinho obrigatório e nome, volumes Datafrete e unidade, <code>conferencia_aceita_digitacao</code>, <code>conferencia_cega</code>), parâmetros do sistema (separar acima, decrementa, permite digitação da quantidade), <code>status_disponiveis</code> (vazio = todos), <code>caixas_padrao</code> ativas, <code>permissoes</code> (019.35, 019.19, 019.20, 580.02, 580.04, 580.05, 433.113), <code>pode_digitar_codigo</code> (parâmetro S ou 580.05), supervisor e tempos da trava (sinal 30 s, validade 120 s). 403 sem 019.35 ou empresa não liberada.` */
	conferencia.contexto(req, res);
});

router.get('/empresas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Empresas ativas liberadas para o usuário (configuração da estação).` */
	conferencia.empresas(req, res);
});

router.get('/setores', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Setores ativos.` */
	conferencia.setores(req, res);
});

router.get('/pedidos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Pedidos a conferir da <code>empresa</code> (tipos 1/2/3, AI/AP/FP, SIT_SEPAR N/P, algum item a separar; mais antigos primeiro, até 500). Só os status disponíveis para conferência, salvo <code>todos=1</code> (F4). <code>cliente</code> e <code>excluir</code>: outros pedidos do cliente. Cada pedido traz <code>em_conferencia</code>, <code>por</code>, <code>estacao</code> e <code>desde</code> (trava da versão pela API ou estação com a versão antiga).` */
	conferencia.pedidos(req, res);
});

router.get('/carrinhos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Carrinhos da <code>empresa</code> aguardando conferência (AC), com pedido, cliente, desde e se estão em conferência.` */
	conferencia.carrinhos(req, res);
});

router.get('/carrinhos/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Busca pelo carrinho lido: <code>{ carrinho, pedido }</code>; 422 <code>recusado</code> com a mensagem (outra empresa, inativo, manutenção, em uso no celular, livre, sem pedido).` */
	conferencia.carrinhoPeloCodigo(req, res);
});

router.post('/carrinhos/:codigo/liberar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Libera na conferência (tecla de atalho do SAX Separação) o carrinho aguardando conferência, sem conferir o pedido: <code>{ empresa, motivo }</code> → <code>{ liberado, carrinho, pedido }</code>; 409 <code>em_uso</code> se o pedido está aberto numa estação; 422 sem motivo ou carrinho não aguardando conferência.` */
	conferencia.liberarCarrinho(req, res);
});

router.post('/sessoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Abre o pedido para conferir: <code>{ empresa, pedido | carrinho, setor_estacao, somente_status (padrão true), autorizacao? }</code>. 201 <code>{ sessao_id, trava: { chave, sinal_s, validade_s }, retomada, cega, pedido: { ..., observacoes[], outros_pedidos[] }, itens: [{ sequencia, produto, descricao, unidade, fator, quantidade, qtde_mov, qtde_faturada, qtde_separada (null às cegas), num_fabricante, num_original, outro_cod, referencias[], embalagens[{ codigo_barras, fator, sigla }], lote_serie, ativo, foto }], setor, setor_fixo, carrinho, caixas_padrao, autorizado_por, nextop }</code> (<code>nextop</code>: <code>{ servidor, porta, caixa, cliente_documento, cliente_nome, precos: { sequencia: unitario } }</code> com a integração Nextop ligada e o envio da separação de pedidos, senão null). 409 <code>em_uso</code> (outra estação, celular ou versão antiga: por, estacao, desde, origem); 422 <code>recusado</code> / <code>fora_dos_status</code>; 403 <code>sem_permissao</code> (580.04 com <code>autorizavel</code>) / <code>autorizacao_invalida</code>.` */
	conferencia.abrir(req, res);
});

router.put('/sessoes/:id/sinal', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Sinal da trava (a cada 30 s): <code>{ chave, leituras, ocorrencias }</code> → <code>{ validade_s, sinal_s, retomada }</code>. A trava vencida é retomada se ninguém abriu o pedido; senão 409 <code>trava_perdida</code>.` */
	conferencia.sinal(req, res);
});

router.get('/sessoes/:id/codigo/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Código lido que não está entre os do pedido: <code>{ produto, descricao, ativo, via (referencia|embalagem|cadastro), fator, sigla, no_pedido, mensagem }</code>; 404 <code>nao_encontrado</code>.` */
	conferencia.codigo(req, res);
});

router.post('/sessoes/:id/ocorrencias', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Leituras recusadas em lote: <code>{ ocorrencias: [{ id_local, tipo, codigo_lido, produto, sequencia, qtde_pedido, qtde_separada, fator, mensagem, data_hora }] }</code> (ou a lista direto) → <code>{ gravadas, repetidas }</code>. O mesmo <code>id_local</code> não grava de novo.` */
	conferencia.ocorrencias(req, res);
});

router.post('/sessoes/:id/setor', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Troca o setor da conferência: <code>{ chave, setor }</code> → <code>{ setor }</code>. 403 sem 019.19; 422 setor fixo da empresa ou inativo.` */
	conferencia.trocarSetor(req, res);
});

router.post('/sessoes/:id/estoque', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Pré-conferência do estoque (não grava): <code>{ itens: [{ sequencia, qtde_separada }], setor? }</code> → <code>{ sem_estoque: [{ sequencia, produto, descricao, separado, estoque }], pode_gravar, precisa_confirmar, setor }</code>.` */
	conferencia.estoque(req, res);
});

router.get('/sessoes/:id/volumes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Volumes já informados para o pedido: <code>[{ item, peso, largura, altura, comprimento }]</code>.` */
	conferencia.volumes(req, res);
});

router.post('/sessoes/:id/gravar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Grava a conferência numa transação: <code>{ chave, id_gravacao (UUID), modo: normal|encerrar, itens: [{ sequencia, qtde_separada }], setor?, volumes: null | [{ peso, largura, altura, comprimento, caixa_padrao_id? }], confirmar_sem_estoque, finalizar_com_diferenca, leituras, ocorrencias, autorizacoes: { "580.02"?: token } }</code> → <code>{ sit_separ, completa, encerrada_incompleta, status_alterado, status, carrinho (liberado|aguardando|null), volumes, observacao_volumes, etiqueta: { modelo_id, nome } | null, diferencas_gravadas, autorizado_por, repetida? }</code>. Repetir o mesmo <code>id_gravacao</code> devolve o resultado sem gravar de novo. 409 <code>trava_perdida</code>, <code>alterado_por_fora</code> (itens), <code>sem_estoque</code> (itens, pode_gravar, precisa_confirmar), <code>diferenca_cega</code> (diferencas); 403 <code>sem_permissao</code> (580.02 autorizável, 019.19, 433.113) / <code>autorizacao_invalida</code>; 422 <code>campos_invalidos</code> (problemas).` */
	conferencia.gravar(req, res);
});

router.post('/sessoes/:id/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Sai sem gravar: <code>{ chave }</code> → <code>{ cancelada }</code> (repetir depois de encerrada devolve <code>cancelada: false</code>).` */
	conferencia.cancelar(req, res);
});

router.post('/autorizacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Autorização na hora por outro usuário (580.02 ou 580.04): <code>{ usuario, senha, permissao, sessao_id? , pedido? }</code> → 201 <code>{ autorizacao, validade_s: 300, autorizador: { codigo, apelido } }</code>. Token de uso único, preso à permissão, ao operador e à sessão/pedido. 401 <code>login_invalido</code>/<code>senha_vencida</code>; 403 sem a permissão; 422 permissão que não se autoriza assim.` */
	conferencia.autorizar(req, res);
});

router.delete('/travas/:pedido', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Supervisor libera a conferência presa de um pedido (sem gravar, com log) → <code>{ liberada, estava_com }</code>; 404 <code>sem_trava</code>.` */
	conferencia.liberarTrava(req, res);
});

router.get('/diferencas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Auditoria da conferência às cegas: <code>empresa</code>, <code>data_inicial</code>/<code>data_final</code> (AAAA-MM-DD), <code>pedido</code>, <code>usuario</code>, <code>finalizou</code> (S = gravou com a diferença, N = voltou a ler), <code>offset</code>, <code>limit</code> (até 1000) → <code>{ total, itens: [{ data_hora, pedido, empresa, apelido, estacao, sequencia, produto, descricao, esperado, lido, diferenca, finalizou }] }</code>. Só empresas liberadas.` */
	conferencia.diferencas(req, res);
});

module.exports = router;
