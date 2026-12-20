const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const mercos = require('../../controllers/integracao/mercos');
const conf = require('../../controllers/integracao/mercos_configuracao');
const pedidos = require('../../controllers/integracao/mercos_pedidos');
const fila = require('../../controllers/integracao/mercos_fila');

/* Venda e Faturamento > Integração Mercos (permissão 433.11 - Sincronizar Dados Mercos). */

router.get('/produtos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Sem consultar=S: as empresas com a Integração Mercos ativa (liberadas ao usuário). Com consultar=S: os produtos da Mercos (todas as páginas)
	   de cada empresa (ou da empresa pedida), com saldo e preço de tabela, ligados ao SAX pelo código Mercos da empresa (produto_mercos_ids), em cadastrados e
	   não cadastrados; com produto (código do SAX), só os códigos Mercos desse produto. Só leitura. Exige 433.11.' */
	mercos.produtos(req, res);
});

// Parâmetros da integração por empresa (tela do desktop TFrmParametroMercos). 1014 - Parâmetros das integrações (ou 315).
router.get('/empresas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Empresas liberadas ao usuário com a situação da Integração Mercos: { data: [{ codigo, nome, configurada, ativa, processado_por (WEB|DESKTOP) }] }. 1014.01 ou 315.01.' */
	conf.empresas(req, res);
});
router.get('/empresa/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Parâmetros da Integração Mercos da empresa (integracao_mercos e as listas mercos_setor_estoque, mercos_tabela_preco e mercos_tipo_pedido). Os tokens nunca voltam: só possui_application_token/possui_company_token e tokens_do_desktop. Traz componentes_disponiveis (fórmula do estoque customizado) e ambiente { cifra_configurada, importacao_web_disponivel }. Empresa sem linha volta com configurado = false e os padrões do desktop. 404 empresa não liberada. 1014.01 ou 315.01.' */
	conf.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Grava os parâmetros da empresa (cria a linha se faltar). Token vazio mantém o atual; o token novo é gravado cifrado em CREDENCIAIS_WEB e também nas colunas do desktop (até 50 caracteres), que continua enviando a fila SAX → Mercos. processado_por = WEB: o SAX Web importa os pedidos (a automação do desktop fica como escolhida). Listas setores_estoque [{ setor }], tabelas_preco [{ tabela, padrao S/N }] (uma padrão) e tipos_pedido_status [{ tipo, status }] trocadas inteiras quando enviadas. 422 com a lista dos problemas (códigos inexistentes, tokens faltando para ligar, setor de estoque e tipo de recebimento padrão faltando com "Quem processa" = SAX Web). 409 sem a chave de criptografia no servidor. Grava o log de alteração. 1014.03 ou 315.03.' */
	conf.salvar(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Testa o acesso à Mercos com o gravado e o digitado ({ empresa_id, url?, application_token?, company_token? }), só com consultas: GET /formas_pagamento, /condicoes_pagamento e /segmentos. { ok, motivo?, formas_pagamento, condicoes_pagamento, segmentos, avisos }. 1014.06 ou 315.03.' */
	conf.testar(req, res);
});
router.get('/segmentos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Segmentos de clientes da Mercos da empresa (?empresa=), para o vínculo do cliente: { data: [{ id, nome }] }. Só consulta. 409 sem os tokens; 502 quando a Mercos não responde. 1014.01, 315.01 ou 433.11.' */
	conf.segmentos(req, res);
});

// Vínculo dos cadastros com a Mercos por empresa (Mais ações > Mercos). tipo: cliente, fornecedor, forma_pagamento,
// tipo_recebimento, status, tipo_pedido ou produto.
router.get('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Vínculo do registro com a Mercos em cada empresa com a integração e liberada ao usuário: { tipo, id, descricao, ativo, integrar_por_empresa, segmento, unidades (produto: [{ unidade_id, sigla, descricao, padrao_saida }]), conflitos: [{ empresa, codigo, registro, descricao }] (código também usado por outro registro), pode_alterar, empresas: [{ empresa_id, empresa_nome, integracao_ativa, processado_por, integrar (S/N), segmento, codigos: [{ codigo, unidade_id }] }] }. 404 tipo ou registro inexistente. 1014.01, 315.01 ou 433.11.' */
	conf.vinculos(req, res);
});
router.put('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Grava o vínculo nas empresas enviadas (as demais ficam como estão), numa transação: { empresas: [{ empresa_id, integrar (S/N; não vale para produto), segmento (cliente), codigos: [{ codigo (só números), unidade_id (produto: uma unidade do produto, um código por unidade) }] }] }. 422 com a lista dos problemas e, para código NOVO já usado por outro registro do mesmo tipo na mesma empresa, usados: [{ empresa, codigo, registro, descricao }]. 409 sem empresa com a integração. Grava o log de alteração no cadastro. 1014.03, 315.03 ou 433.11.' */
	conf.salvarVinculos(req, res);
});

// Vínculo do colaborador com a Mercos (Colaboradores > Mais ações > Mercos): código do usuário na Mercos e setor de estoque
// por tipo de pedido, usados na importação dos pedidos.
router.get('/colaborador/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Vínculo do colaborador com a Mercos POR EMPRESA liberada ao usuário (cada conta Mercos tem o seu número do usuário): { id, nome, ativo, empresas: [{ empresa_id, empresa_nome, integracao_ativa, processado_por, mercos_id, mercos_origem (empresa = gravado para a empresa; desktop = o do desktop, cad_vend.MERCOS_ID, que vale com uma conta Mercos só na base; vazio = sem código), setores_por_tipo: [{ tipo_pedido_id, tipo_pedido, setor_id, setor, empresa }], setores_origem (empresa|desktop|vazio) }], opções tipos_pedido: [{ valor, texto }] e setores: [{ valor, texto, empresa }], pode_alterar }. Só consulta: nada é gravado. 404 colaborador inexistente. 1014.01, 315.01 ou 433.11.' */
	conf.colaborador(req, res);
});
router.put('/colaborador/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Grava o vínculo nas empresas enviadas (as demais ficam como estão), numa transação: { empresas: [{ empresa_id, mercos_id (vazio tira), setores: [{ tipo_pedido_id, setor_id }] }] } (o corpo antigo { mercos_id, setores } vale para todas as empresas liberadas). Os setores enviados trocam os da empresa; com uma conta Mercos só na base, o código e os setores também vão para as colunas do desktop. 422 com os problemas (tipo repetido, setor de empresa não liberada, empresa sem a integração) e, para código já usado por outro colaborador na mesma empresa, usados: [{ empresa, codigo, colaborador, nome }]. 409 sem empresa com a integração. Grava o log de alteração do colaborador. 1014.03, 315.03 ou 433.11.' */
	conf.salvarColaborador(req, res);
});

// Pedidos lidos da Mercos (etapa 2: importação pelo SAX Web). Tela Parâmetros e Configurações > Integrações > Mercos > Pedidos da Mercos.
router.get('/pedidos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Pedidos lidos da Mercos (tabela de controle da importação), das empresas liberadas ao usuário: { total, data: [{ id, empresa, mercos_id, numero, data_emissao, data_alteracao, status_mercos (CANCELADO|ORCAMENTO|PEDIDO), cliente_nome, cliente_documento, valor_total, situacao (AGUARDANDO|IMPORTADO|COM_ERRO|DESCARTADO|CANCELADO), pendencia, tentativas, proxima_tentativa, pedido_id, pedido_compra_id, destino (VENDA|COMPRA), pedido_situacao, pedido_total, pode_reprocessar, pode_descartar }] }. Filtros: situacao (lista separada por vírgula), destino (VENDA,COMPRA), com_pendencia=1, empresa, data_inicial/data_final (emissão), busca (número, cliente, documento, pendência, código da Mercos ou do SAX), avancado (JSON do filtro avançado; 422 se inválido), ordem, offset, limit; somente_total=1 devolve só { total }. 1014.01, 315.01 ou 433.13.' */
	pedidos.listar(req, res);
});
router.get('/pedidos/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Catálogo do filtro avançado dos pedidos da Mercos: { campos, atalhos }.' */
	pedidos.filtros(req, res);
});
router.post('/pedidos/reprocessar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Lê de novo na Mercos (GET /v2/pedidos/{id}) e importa os pedidos escolhidos: { ids: [..] } (até 200). Só os com erro, aguardando, descartados ou com pendência; 409 sem reprocessar nenhum quando algum não pode (lista em invalidos) ou quando a empresa não é processada pelo SAX Web. { message, resultados: [{ id, numero, resultado, pedido_id, pedido_compra_id, pendencia }] }. 433.13.' */
	pedidos.reprocessar(req, res);
});
router.post('/pedidos/descartar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Descarta a pendência dos pedidos escolhidos: { ids: [..] }. Tudo ou nada: 409 quando algum não tem pendência. Não importado → DESCARTADO (a rotina não tenta mais); importado com pendência → só apaga a pendência. Grava o log de alteração. 433.14.' */
	pedidos.descartar(req, res);
});
router.get('/pedidos/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Detalhe de um pedido lido da Mercos: a linha da listagem, o resumo do pedido (itens, cliente, pagamento, entrega), as pendências e o pedido de venda ou de compra do SAX. 404 inexistente ou de empresa não liberada. 1014.01, 315.01 ou 433.13.' */
	pedidos.detalhe(req, res);
});
router.post('/empresa/:id/sincronizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Importa agora os pedidos alterados na Mercos da empresa (GET /v2/pedidos?alterado_apos=, todas as páginas): { message, lidos, importados, aprovados, cancelados, com_pendencia (aguardam ajuste de cadastro), com_erro (falha ao gravar), com_aviso (importados usando um padrão), sem_mudanca, ignorados, mensagens }. 409 com a integração desligada, processada pelo SAX desktop, sem opção de importação marcada ou já em andamento. 502 quando a Mercos não responde. 433.13.' */
	pedidos.sincronizar(req, res);
});

router.get('/empresa/:id/fila', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Fila de envio à Mercos da empresa (pendencias_integracao com API = MERCOS): { total, contagem: { total, aguardando, com_erro, esgotada, desktop }, data: [{ id, objeto, objeto_nome, id_objeto, descricao, produto_id, valor, data_cadastro, data_integracao, resultado, tentativas, situacao (aguardando|com_erro|esgotada|desktop), situacao_nome, pode_reenviar }] }. A web envia estoque, preço, situação do pedido, nota fiscal, títulos vencidos e os cadastros (produto, grupo, subgrupo, característica de grade, tabela de preço, cliente e listas do cliente, transportadora, condição e forma de pagamento, status e tipo de pedido); fotos, preço promocional e alteração de pedido (situacao = desktop) seguem com o SAX desktop. Filtros: situacao (lista separada por vírgula), objeto, busca, offset, limit. 404 empresa não liberada. 1014.01, 315.01 ou 433.11.' */
	fila.listar(req, res);
});
router.post('/empresa/:id/fila/reenviar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Envia agora as pendências escolhidas { ids }, mesmo as que esgotaram as tentativas: { message, processadas, enviadas, erros, itens: [{ id, objeto, id_objeto, ok, aguardar, mensagem }] }. 404 se alguma não existe mais; 409 com pendência que o SAX desktop ainda envia entre elas, com a integração desligada ou processada pelo desktop, ou com a rotina enviando a fila. 433.11.' */
	fila.reenviar(req, res);
});
router.post('/empresa/:id/fila/enviar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Varre as notas (autorizadas ainda não enviadas e canceladas já enviadas) e envia agora a fila da empresa, respeitando as esperas entre as tentativas: { message, varredura: { notas, exclusoes }, processadas, enviadas, erros, itens }. 409 com a integração desligada, processada pelo desktop, sem tokens ou com a rotina enviando a fila. 433.11.' */
	fila.enviar(req, res);
});
router.post('/empresa/:id/fila/titulos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Enviar títulos vencidos: põe na fila os títulos vencidos e em aberto ainda não enviados e os já enviados pagos desde a última vez (só clientes com código da Mercos na empresa), grava a data e envia a fila: { message, vencidos, pagos, envio }. 409 com "Enviar os títulos vencidos" desmarcado, integração desligada ou processada pelo desktop. 433.15.' */
	fila.titulos(req, res);
});
router.delete('/empresa/:id/fila', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Exclui as pendências escolhidas { ids } (tudo ou nada; 404 se alguma não existe mais). Grava o log de alteração. 433.14.' */
	fila.excluir(req, res);
});
router.post('/empresa/:id/carga/codigos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Busca na Mercos os códigos dos produtos (todo o catálogo, GET /produtos) e vincula aos produtos do SAX pelo SKU (código-sigla da unidade), em segundo plano: responde 202 e o sino avisa ao terminar ({ lidos, vinculados, sem_produto }). 409 com a integração desligada, processada pelo desktop ou sem tokens. 433.11.' */
	fila.codigos(req, res);
});
router.post('/empresa/:id/carga/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Carga inicial: põe na fila de envio à Mercos todos os registros da empresa que passam nas regras da integração (tipo = clientes, produtos, estoques, precos ou auxiliares: tabelas de preço, grupos, subgrupos, transportadoras, condições e formas de pagamento, status e tipos de pedido); a rotina automática envia aos poucos. { message, tipo, rotulo, objetos: { OBJETO: quantidade }, total }. 422 tipo desconhecido; 409 com a integração desligada, processada pelo desktop ou sem tokens. 433.11.' */
	fila.carga(req, res);
});

module.exports = router;
