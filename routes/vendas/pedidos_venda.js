var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var pedidos = require("../../controllers/vendas/pedido_venda");

/* Vendas > Orçamentos, Ordens de serviço e Pedidos do SAX Web (cad_orca). A rota antiga /pedido continua para o aplicativo. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista orçamentos, ordens de serviço, pedidos ou contratos conforme <code>tela</code> (<code>contratos</code>: TIPO 4 nas duas fases, 017.01 em aberto e 019.01 finalizados; <code>vencimento</code>=vencendo|vencidos|vigentes; <code>data_tipo</code> também inicio_vigencia e fim_vigencia): <code>orcamentos</code> (tipo 1/2 em aberto, reprovados ou cancelados sem data do pedido; exige 017.03), <code>os</code> (tipo 3 na mesma fase; exige 017.04) ou <code>pedidos</code> (aprovados em diante, origem orçamento ou OS; exige 019.03 e/ou 019.04, e <code>origem</code>=orcamento|os filtra). Filtros: <code>situacao</code> (lista ou <code>todas</code>; padrão EA, ou AI,AP,FP em pedidos), <code>filial</code>, <code>vendedor</code>, <code>cliente</code>, <code>status</code> (lista), <code>data_tipo</code> (cadastro, pedido ou entrega) com <code>data_inicio</code>/<code>data_fim</code>, <code>texto</code> (cliente, documento, vendedor, número, identificação interna ou código externo), <code>ordem</code> (JSON [{campo, ordem}]: codigo, data_cadastro, data_pedido, previsao_entrega, cliente, vendedor, total_geral, situacao, status, empresa), <code>offset</code>, <code>limit</code> (até 100; -1 = todos, para exportação). Sem 017.13/019.09, só os registros em que o usuário é vendedor ou técnico. Devolve <code>total</code>, <code>valor_total</code> e as <code>permissoes</code> das ações.` */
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
    /* #swagger.description = `Inclui orçamento (tipo 1) ou ordem de serviço (<code>tipo</code>=3) com <code>produtos</code>, <code>servicos</code> e <code>parcelas</code>, numa transação. Exige 017.05; com <code>finalizar</code>=true já grava aprovado (pedido) e exige 017.11. Com token de integração, a empresa (<code>filial_id</code>) precisa estar na Liberação de filial do usuário dele (403 empresa_nao_liberada). Usuário = o logado; totais recalculados (desconto geral rateado nos itens, como o desktop) e parcelas conferidas com o total (422 com a lista dos problemas). <b>Preço de cada produto pelo serviço de preços</b> (POST /pedidos_venda/precos): <code>unitario</code> ausente = o preço do cliente; diferente dele exige 017.61; <code>tabela</code> do item diferente da do orçamento exige 017.36; líquido abaixo do mínimo (desconto máximo do produto/tabela/unidade ou da forma, promoção) exige 017.14 ou <code>liberacao</code> do supervisor (POST /pedidos_venda/liberacao_preco) — 422 com o que passou do limite. <b>Desconto máximo do vendedor</b> (parâmetro da empresa, vale também no PUT): acima dele, <code>finalizar</code> exige <code>autorizacao_desconto</code> (POST /pedidos_venda/autorizacao_desconto) — sem ela, 422 com <code>codigo</code>=autorizacao_desconto e os itens; salvar sem finalizar passa, com o <code>aviso</code>. <b>Impostos calculados pela API</b> (serviço de tributação, na mesma transação; os impostos do corpo são ignorados) e gravados em cad_orca, pro_orca, ser_orca e pro_orca_ibscbs/ser_orca_ibscbs; TOTAL_GERAL pela fórmula do desktop (com ICMS ST, FCP-ST, ICMS recolhido e retenções). Campos fiscais: <code>transacao</code> (código; com a transação padrão da empresa preenchida vale ela — GET /pedidos_venda/transacoes), <code>consumidor_final</code> (S/N; sem ele, o do cliente), <code>indicador_presenca</code> (código da NF-e 0–5 ou 9; gravado no índice do desktop), <code>tributos</code> (N = caixa "Tributos" desmarcada: ICMS, IPI, PIS/COFINS, ISS e retenções zerados; IBS/CBS pela regra), <code>subtr_irff</code>/<code>subtr_inss</code>/<code>subtr_issqn</code>/<code>subtr_csll</code>. Transação obrigatória para finalizar. A resposta traz <code>avisos_impostos</code>. <b>CRM</b>: <code>crm</code> (oportunidade), <code>evento</code>, <code>midia</code> e <code>campanha</code> (códigos conferidos, 422 se não existem; ausentes = 0 na inclusão e mantidos na alteração). <b>Unidade do produto</b>: <code>produtos[].unidade</code> (sigla) e/ou <code>produtos[].item_unid</code> precisam ser uma unidade do produto (422; unidade não fracionável só aceita quantidade inteira); o preço e pro_orca saem nessa unidade. Sem ela, a unidade de venda padrão (item novo) ou a gravada. Travas comerciais (não valem para contrato): cliente de outro vendedor exige 001.18; <code>data_validade</code> (orçamento) diferente da padrão ou da gravada exige 017.66; finalizar vencido exige 017.67; estoque insuficiente e bloqueio do cliente conforme os parâmetros (liberação 017.21). O que pode ser confirmado volta em 422 <code>codigo</code>=confirmar_travas com <code>confirmacoes</code> [{ chave, titulo, motivos, texto }]; mande de novo com <code>confirmacoes</code>: ["credito", "vencido", "estoque", "custo", "margem"]. Ao <b>finalizar</b> também: produto de custo médio zero (barra ou pede confirmação, conforme o parâmetro da empresa) e margem bruta abaixo do mínimo (017.38). Com o parâmetro ligado, cliente com orçamento em aberto vencido não recebe outro sem a 017.71. Unidade diferente da padrão de venda ou da gravada exige 017.65. <b>Endereço de entrega</b>: sem <code>entrega</code>, o de entrega do cadastro do cliente ou, sem ele, o principal; <code>entrega</code> { cep, endereco, numero, complemento, bairro, cidade, estado, codigo_ibge } diferente disso exige 017.32 (não vale para contrato).` */
    require('../../controllers/vendas/pedido_venda_gravacao').criar(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera um registro. Em aberto (EA, 017.06): cabeçalho, itens (por sequência, sem perder o separado/faturado), serviços e parcelas — lista ausente no corpo fica como está; <code>finalizar</code>=true aprova (017.11). Pedido aprovado (AI/AP, 019.05): só dados gerais (contato, previsão de entrega, observações, frete/transportadora, volumes e veículo), <b>sem recalcular os impostos</b> (trocar o frete devolve <code>aviso</code>). Demais situações: 409. Em aberto, os impostos são recalculados como no POST (a transação gravada é mantida; com a transação padrão da empresa vazia, <code>transacao</code> pode trocá-la). Travas comerciais (não valem para contrato): cliente de outro vendedor exige 001.18; <code>data_validade</code> (orçamento) diferente da padrão ou da gravada exige 017.66; finalizar vencido exige 017.67; estoque insuficiente e bloqueio do cliente conforme os parâmetros (liberação 017.21). O que pode ser confirmado volta em 422 <code>codigo</code>=confirmar_travas com <code>confirmacoes</code> [{ chave, titulo, motivos, texto }]; mande de novo com <code>confirmacoes</code>: ["credito", "vencido", "estoque", "custo", "margem"]. Custo zerado e margem mínima (017.38) ao finalizar, orçamento vencido do cliente novo (017.71) e unidade do produto (017.65) como no POST. <b>Endereço de entrega</b>: ausente, fica o gravado (ou o padrão do cliente novo, quando ele muda); <code>entrega</code> diferente do gravado exige 017.32 em aberto e 019.29 no pedido aprovado (não vale para contrato).` */
    require('../../controllers/vendas/pedido_venda_gravacao').alterar(req, res);
});

router.post('/precos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Preço de venda de cada item para o cliente, como o desktop (serviço único services/precos/venda.js): corpo { filial, cliente, forma_pagamento, tabela, produtos: [{ produto, sequencia?, tabela?, item_unid? }], servicos: [{ servico, sequencia? }] }. Para cada produto: <code>unitario</code> (tabela ou promoção × índice do indexado × fator da unidade × fator do cliente + acréscimos do cliente e da forma − descontos embutidos), <code>desconto_perc</code> (descontos automáticos no campo de desconto do item), <code>preco_tabela</code>, <code>minimo_unitario</code>, <code>desconto_maximo_perc</code> e <code>desconto_maximo_fonte</code> (produto, forma, promocao, sem_forma, sem_preco), <code>origem</code> (linhas "de onde veio o preço") e <code>unidades</code> do produto ({ id, item, sigla, fator_val, fator_qtde, fracionavel, padrao (de saída), entrada (padrão de entrada) }). Mais <code>permissoes</code> (alterar_unidade 017.65, alterar_unitario 017.61, abaixo_minimo 017.14, trocar_tabela 017.36), <code>liberacao_supervisor</code> (parâmetro DESCONTO_ACIMA_MAX_SUPERVISOR) e <code>casas</code>. Só consulta; exige 017.05 ou 017.06 (ou 031.01, da nota de saída manual).` */
	require('../../controllers/vendas/pedido_venda_precos').consultar(req, res);
});

router.post('/liberacao_preco', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Liberação do supervisor para um item abaixo do preço mínimo (como a senha do supervisor do desktop): { usuario, senha, produto, liquido_unitario, minimo_unitario?, orcamento? }. Confere o login (tentativas erradas contam) e a permissão 017.14 de quem entrou; devolve <code>liberacao</code> (código assinado, 30 minutos, só para o usuário logado, o produto e até o valor líquido informado), que vai em <code>produtos[].liberacao</code> no POST/PUT /pedidos_venda. Registra na auditoria. 409 com o parâmetro DESCONTO_ACIMA_MAX_SUPERVISOR desligado; 422 login inválido; 403 sem 017.14.` */
	require('../../controllers/vendas/pedido_venda_precos').liberar(req, res);
});

router.post('/autorizacao_desconto', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Autorização para finalizar o orçamento com desconto acima do desconto máximo do vendedor (Empresas > Parâmetros da empresa > Vendas: "Limitar o desconto do vendedor" e "Desconto máximo do vendedor (%)"): { usuario, senha, filial, desconto_perc, orcamento? }. Quem autoriza precisa ser supervisor ou ter a 017.14; o login conta tentativas erradas. Devolve <code>autorizacao</code> (código assinado, 30 minutos, só para o usuário logado, aquele orçamento — 0 = novo — e até o % autorizado), que vai em <code>autorizacao_desconto</code> no POST/PUT /pedidos_venda com <code>finalizar</code>. Registra na auditoria. Exige 017.11; 409 com o parâmetro da empresa desligado; 422 login inválido; 403 se quem entrou não pode autorizar.` */
	require('../../controllers/vendas/pedido_venda_precos').autorizarDesconto(req, res);
});

router.get('/transacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Campo Transação do orçamento/pedido/OS (SAX Web e aplicativo) da empresa <code>filial</code>: <code>parametro</code> (transação padrão de Empresas > Parâmetros da empresa > Vendas; preenchido = a tela esconde o campo e vale ela) e <code>transacoes</code> (saída para cliente, ativas, de venda/outras saídas/transferência, liberadas ao vendedor em transacoes_vendedor como o desktop; supervisor vê todas). 404 para empresa não liberada ao usuário.` */
	require('../../controllers/vendas/pedido_venda_transacoes').listar(req, res);
});

router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Relatório personalizado de orçamentos, OS e pedidos (botão Imprimir da consulta do SAX desktop, TFRM_RelatorioOrcamentos): os mesmos filtros e a visibilidade da listagem (<code>tela</code>, <code>situacao</code>, <code>texto</code>, <code>filial</code>, <code>vendedor</code>, <code>cliente</code>, <code>status</code>, <code>data_tipo</code>/<code>data_inicio</code>/<code>data_fim</code>, <code>avancado</code>, <code>codigos</code>) mais <code>produto</code>, <code>grupo</code>, <code>transportadora</code>, <code>centro_custo</code>, <code>tipo_pedido</code>, <code>destacados</code>=S, <code>pronta_entrega</code>=S e <code>itens</code>=faturados|nao_faturados|separados|nao_separados. Opções: <code>tipo</code>=analitico|sintetico, <code>agrupar</code>=nenhum|cliente|status|empresa|vendedor|tipo_pedido|estado|tipo_os (só com <code>tela</code>=os), <code>exibir_produtos</code>=S, <code>exibir_servicos</code>=S, <code>margem</code>=S (custo médio gravado nos itens × quantidade; exige 017.42, 019.23 em pedidos), <code>exibir_nome</code>=razao|fantasia|razao_fantasia|fantasia_razao, <code>data_exibir</code>=validade|previsao|aprovacao, <code>ordem</code>=codigo|data|cliente|vendedor|total, <code>somente_total</code>=1. Exige 017.08 (019.07 em pedidos); sem 017.47 (019.26) só os registros do próprio usuário. Com <code>tela</code>=os entram as ordens em aberto (017.04) e as que já viraram pedido (019.04), com o técnico e o tipo de OS de cada uma; quem tem a 019.04 precisa também da 019.26 e da 019.23 para outros vendedores e para a margem. Até 20.000 registros (422 acima). Resposta: { total, opcoes, grupos, totais, data, margem, sem_custo }.` */
	require('../../controllers/vendas/pedido_venda_relatorio').relatorio(req, res);
});

router.get('/itens', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Produtos e serviços dos registros da listagem (botão Excel da consulta do SAX desktop: "Produtos do Pedido/Orçamento" e "... na tela"), para a exportação em planilha: os mesmos filtros e a visibilidade de GET /pedidos_venda (<code>tela</code>, <code>situacao</code>, <code>texto</code>, <code>filial</code>, <code>status</code>, datas, <code>avancado</code>) e <code>codigos</code>=1,2,3 para registros escolhidos (o da prévia ou os selecionados). <code>somente_total</code>=1 devolve { total, registros }. Exige a permissão de exportação da tela: 017.64 Exportação Excel (orçamentos), 017.08 (OS) ou 019.07 (pedidos). Até 100.000 linhas.` */
	require('../../controllers/vendas/pedido_venda_itens').listar(req, res);
});
router.post('/atualizar_valores/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `"Atualizar custos e valores do orçamento" (017.70, consulta do SAX desktop): prévia, sem gravar, de { codigos: [..] } (até 50 orçamentos/OS em aberto): para cada item o antes e o depois do valor unitário (preço do cliente pelo serviço único de preços: tabela, promoção e validade, índice, unidade, cliente e forma de pagamento), do desconto (o % fica quando cabe no novo mínimo; senão vai ao máximo permitido), do custo médio e do último custo, e os totais. Regras da empresa: ATUALIZA_PRECO_ORCAMENTO_PEDIDO e ATUALIZA_CUSTO_ORCAMENTO_PEDIDO (NUNCA, SEMPRE, PERGUNTAR). Manter um preço diferente do preço do cliente exige 017.61.` */
	require('../../controllers/vendas/pedido_venda_valores').previa(req, res);
});
router.post('/atualizar_valores', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Grava a atualização de custos e valores: { registros: [{ codigo, versao, manter: [sequências que ficam com o preço atual, exige 017.61], precos: S|N, custos: S|N }] }. Cada registro numa transação, pela mesma rotina da gravação do orçamento (preço mínimo, desconto máximo, impostos e parcelas recalculadas na proporção do novo total). Resposta: { resultados: [{ codigo, ok, message, erros }] }. Exige 017.70; só em aberto.` */
	require('../../controllers/vendas/pedido_venda_valores').atualizar(req, res);
});

/* Prévia e "Mais ações" das listagens (controllers/vendas/pedido_venda_acoes.js) */
const acoes = require('../../controllers/vendas/pedido_venda_acoes');
router.get('/situacao_cliente', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Situação do cliente escolhido no orçamento ou na OS: ?cliente=&filial=&tipo=&orcamento=. Resposta: <code>permitido</code> (false quando o cliente é da carteira de outro vendedor e o usuário não tem a 001.18 ou, no tipo 1, quando tem orçamento em aberto vencido, o parâmetro manda verificar e falta a 017.71; <code>titulo</code> e <code>message</code> explicam) e <code>avisos</code> (motivos do bloqueio de venda, quando a etapa "Início do orçamento" está marcada nos parâmetros de bloqueio; só informa). Exige 017.05 ou 017.06.` */
	require('../../controllers/vendas/pedido_venda_travas').situacaoCliente(req, res);
});
router.get('/enderecos_cliente', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Endereços do cliente para a entrega do orçamento: ?cliente=. Resposta: <code>padrao</code> ("entrega" quando o cadastro tem endereço de entrega, senão "principal"), <code>principal</code> e <code>entrega</code> (null sem ele), cada um com cep, endereco, numero, complemento, bairro, cidade, estado e codigo_ibge. Exige 017.05, 017.06 ou 019.05; cliente de outro vendedor exige 001.18.` */
	require('../../controllers/vendas/pedido_venda_entrega').enderecosCliente(req, res);
});
router.get('/parametros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Regras dos parâmetros do sistema usadas pelas telas de vendas: <code>motivo_exclusao_reprovacao</code> e <code>motivo_minimo</code> (MOTIVO_EXCLUIR_REPROVAR_ORC), <code>duplicar_desabilitado</code> (DESABILITAR_DUPLICAR_ORCA), <code>visibilidade</code> (PERMISSAO_FILIAL_SETOR), <code>setor_da_empresa</code> (SETOR_ESTOQU_FILIAL_SELECIONADA sem 050.08: busca de setor só da empresa do registro) e <code>projeto_ativo</code> (módulo Projetos liberado). Com <code>?filial=</code>, também <code>dias_validade</code> (validade do orçamento novo), <code>projeto_obrigatorio</code> e <code>atividade_obrigatoria</code> da empresa (só no orçamento).` */
	acoes.parametros(req, res);
});
/* Previsão de viagem do orçamento (chamado 51693; controllers/vendas/previsao_viagem.js). A gravação vai no POST/PUT do orçamento. */
const previsaoViagem = require('../../controllers/vendas/previsao_viagem');
router.get('/previsao_viagem/situacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Previsão de viagem do orçamento: <code>ativa</code> (parâmetro do sistema PREVISAO_VIAGENS e as tabelas do desktop), <code>permitido</code> (017.80 Previsão de Viagem), <code>com_cte</code> (o banco tem a coluna COM_CTE), os tipos de veículo ativos com o valor por km e, com <code>?filial=</code>, <code>rota</code> (a empresa tem a chave da API do Google Maps: a tela mostra o botão "Calcular pela rota").` */
	previsaoViagem.situacao(req, res);
});
router.get('/previsao_viagem/km', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Distância da cidade (municipios.DISTANCIA_KM), como o desktop: <code>?cliente=</code> (cidade de entrega do cliente, senão a do endereço principal) ou <code>?ibge=</code>. Devolve { km, cidade, uf, ibge, origem: entrega|principal|cidade }.` */
	previsaoViagem.km(req, res);
});
router.get('/previsao_viagem/rota', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Distância pela rota do Google Maps (botão "Calcular pela rota" da previsão de viagem): <code>?filial=</code> (origem: endereço da empresa, que precisa ter o parâmetro "Chave da API do Google Maps"), <code>?orcamento=</code> (destino: endereço de entrega gravado no orçamento, se for do mesmo cliente) e <code>?cliente=</code> (senão o de entrega do cliente, senão o principal). A API consulta o Google Routes com a chave da empresa (que nunca vai para o navegador; a mesma rota fica guardada por 12 horas). Devolve { km (só ida, de carro), duracao_min, origem { nome, texto }, destino { texto, fonte: orcamento|entrega|principal }, link (a rota no Google Maps) }. Exige 017.80 (403); empresa não liberada = 404; sem chave, sem endereço ou sem rota = 422; erro do Google = 502.` */
	previsaoViagem.rota(req, res);
});
router.post('/previsao_viagem/calcular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Sugestão da previsão de viagem: { produtos: [{ produto, quantidade }], km, escolhas: { produto: tipo }, veiculo_menor: S|N, viagens: [{ tipo, quantidade }] (as corrigidas pela tela, só para mais), dados: { forma_pagamento_id, data_base: DATA_CADASTRO|DATA_PREVISAO_ENTREGA, quantidade_parcelas, dias_primeira, formato: DIA_VENCIMENTO|INTERVALO_PARCELAS, dia_intervalo, tipo_recebimento_id }, filial, data_cadastro, previsao_entrega }. Viagens de cada produto com casas decimais pela capacidade cadastrada no produto (carga_produto_tipoveiculo); por tipo, a soma arredondada para cima, e a sobra num veículo menor e mais barato quando cabe. Valor da viagem = km × valor por km do tipo. Devolve { sugestao: { itens, tipos, sem_capacidade }, viagens, erros, total_viagens, valor_total, parcelas, avisos_parcelas, tipos }.` */
	previsaoViagem.calcular(req, res);
});
router.get('/:id/faturar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Prévia da janela "Faturar pedido" (etapa 1 do faturamento de saída): <code>transacoes</code> de venda liberadas ao usuário, <code>transacao</code> escolhida (<code>?transacao=</code>; padrão a do pedido) com plano financeiro, setor e se confere a separação, <code>series</code> da empresa com o <code>numero</code> que a nota vai receber (<code>numero_editavel</code>/<code>numero_obrigatorio</code> pela numeração da série), <code>itens</code> com o que falta faturar (<code>saldo</code>) e o máximo de agora (<code>maximo</code>: a separada quando a transação confere a separação), <code>parcelas</code> do pedido, <code>rastreabilidade</code> (true com o parâmetro "Informar rastreabilidade nas vendas" ligado: os produtos aceitam <code>rastreabilidade</code> no POST) e <code>permissoes.liberar_credito</code> (017.21). Com <code>?pedidos=702,703</code> (vários pedidos do mesmo cliente numa nota, etapa 3, até 50): <code>pedidos</code> (cliente, forma de pagamento, vendedores), <code>pendencias</code> (cliente, empresa, transação ou responsável diferentes), itens com o campo <code>pedido</code>, <code>parcelas</code> de cada pedido, <code>parcelas_nota</code> (forma igual), <code>formas_diferentes</code>, <code>formas</code>, <code>tipos_recebimento</code>, <code>tipo_recebimento_padrao</code> e <code>vendedores</code>. Com o parâmetro "Previsão de viagens" e previsão gravada no pedido: <code>previsao_viagem</code> [{ pedido, modalidade CIF|FOB|OUTRO, com_cte, km, valor_frete, viagens [{ tipo, descricao, previstas, faturadas }], veiculo (placa do pedido), previstas, faturadas, acima, sem_tipo }] e <code>permissoes.faturar_acima_previsao</code> (031.11); com o parâmetro da empresa "Plano financeiro da conta a pagar do frete", também <code>frete_pagar</code> { gerar, motivo, proprio, pedidos, placa, tipo, fornecedor { codigo, nome }, origem proprietario|transportadora_veiculo|transportadora_pedido, valor (viagem do tipo), vencimento, dias, plano, centro, historico } e <code>permissoes.alterar_frete_pagar</code> (1054.01). Exige 019.16; pedido de empresa não liberada ou não visível = 404.` */
	require('../../controllers/vendas/pedido_venda_faturar').previa(req, res);
});

router.post('/:id/faturar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Fatura o pedido (tipos 1 a 3, aprovado ou faturado em parte) numa transação: { transacao, serie, numero_nf? (série com numeração digitada ou editável), plano?, setor?, itens?: [{ tipo: P|S, sequencia, quantidade, rastreabilidade?: { lote, quantidade?, fabricacao, validade }, dados_veiculo? }] (sem ele, tudo o que falta; <code>rastreabilidade</code> só nos produtos e com o parâmetro ligado, vai para o rastro da NF-e no lugar do que sairia dos lotes; quantidade vazia = a que está sendo faturada; <code>dados_veiculo</code> só nos produtos, com os campos de POST /faturamentos/saida), atualizar_situacao? (transação que pergunta), liberar_credito? (017.21), observacoes?, pedidos? (vários pedidos do mesmo cliente, empresa, transação e responsável numa nota, até 50: cad_nf.PEDIDO = 0 e um vínculo por pedido; itens com <code>pedido</code>), forma_pagamento? e tipo_recebimento? (vários pedidos: obrigatória quando as formas dos pedidos são diferentes; refaz as parcelas a partir de hoje) }. Grava cad_nf, vendedores, produtos pela rotina única de estoque (com os lotes separados no pedido), serviços, tributos pelo serviço de tributação (empresa sem recalcular: os do pedido como digitados), títulos a receber das parcelas do pedido (total diferente: reparte pela cobrança do frete; com responsável financeiro, o título dele pelo agrupamento), pedidos_nf/itens_ped_fatur/lotes_series_ped_fatur, quantidades e situação do pedido (FP/FI) e datas de compra do cliente; depois as comissões. 201 com <code>nota</code>, <code>numero</code>, <code>serie</code>, <code>total</code>, <code>titulos</code>, <code>situacao</code>, <code>transmitir_automatico</code> e <code>avisos</code>. 403 sem 019.16; 422 com a lista dos problemas; 409 número repetido na série, venda bloqueada (<code>codigo</code>=credito, <code>motivos</code>, <code>pode_liberar</code>), viagens acima das previstas para o tipo do veículo da placa sem a 031.11 (<code>codigo</code>=previsao_viagem, <code>permissao</code>) ou confirmação pendente (<code>codigo</code>=confirmar, <code>confirmacoes</code> [{ chave, titulo, mensagem }]: previsao_acima com a 031.11, fob_sem_frete com frete FOB zerado; reenvie com <code>confirmacoes</code>: [chaves]). Previsão do tipo Outro devolve o aviso de conferir o CT-e. Conta a pagar do frete (parâmetro da empresa com o plano; CIF e FOB): título em aberto na mesma transação, para o proprietário do veículo da placa (sem ele, a transportadora do veículo; sem ela, a do pedido), com o valor da viagem do tipo, vencimento na emissão + dias do parâmetro, documento = número da nota e CHAVE_MVTO = nota; veículo próprio, sem placa, sem tipo ou sem fornecedor não gera e avisa. <code>frete_pagar</code>? { gerar, fornecedor, valor, vencimento } troca os dados ou não gera (exige 1054.01: 403 com <code>permissao</code>); título inválido = 422. A resposta traz <code>frete_pagar</code> { titulo, fornecedor, valor, vencimento, historico, alterado } ou null.` */
	require('../../controllers/vendas/pedido_venda_faturar').faturar(req, res);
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
router.delete('/:id/observacoes/:obs', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Exclui uma observação (obs_orc) do registro, como o desktop. Exige 017.25 (orçamento/OS) ou 019.22 (pedido); 404 se a observação não for do registro.` */
	acoes.excluirObservacao(req, res);
});
/* Aprovação pela conta corrente do vendedor (464.11; controllers/vendas/pedido_venda_conta_corrente.js) */
const contaCorrenteVendedor = require('../../controllers/vendas/pedido_venda_conta_corrente');
router.get('/:id/conta_corrente', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Aprovação pela conta corrente do vendedor: itens com a diferença para a tabela, o limite e o crédito de cada um, saldo do vendedor (atual, do registro e final), aprovação gravada e se pode gravar ou retirar. Custo e margem só com a 464.13. Exige 464.11.` */
	contaCorrenteVendedor.consultar(req, res);
});
router.post('/:id/conta_corrente', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Aprova { itens: [{ id, valor }], observacao?, confirmar_margem? }: crédito de cada item até a diferença abaixo da tabela, lançado sem aceite ao faturar. Exige 464.11. 409 se o registro estiver cancelado, reprovado, baixado ou faturado, for contrato, não gerar débito ou já tiver sido faturado em parte com o crédito; 422 com os itens inválidos ou, com codigo margem_minima, quando a margem fica abaixo da mínima da empresa (repita com confirmar_margem: true).` */
	contaCorrenteVendedor.aprovar(req, res);
});
router.delete('/:id/conta_corrente', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Retira a aprovação pela conta corrente do vendedor, antes de faturar. Exige 464.11; 409 sem aprovação ou com produtos já faturados.` */
	contaCorrenteVendedor.retirar(req, res);
});
/* Anexos (anexo + anexo_pedido do desktop; controllers/vendas/pedido_venda_anexos.js) */
const anexosVenda = require('../../controllers/vendas/pedido_venda_anexos');
router.get('/:id/anexos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Anexos do registro (sem o conteúdo), se o tipo de pedido exige anexo para finalizar (OBRIGATORIO_ANEXO_PEDIDO do sistema e do tipo de pedido) e se o usuário pode incluir/remover (017.77 em aberto, 019.38 no pedido). Mesma permissão de consulta do registro.` */
	anexosVenda.listar(req, res);
});
router.post('/:id/anexos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Inclui anexos { arquivos: [{ nome, descricao?, conteudo (base64) }] }: até 5 por vez e 20 por registro, PDF, JPG, PNG, Word, Excel ou texto, até 10 MB cada (menos se o banco aceitar pacotes menores). Exige 017.77 (orçamento/OS/contrato em aberto) ou 019.38 (pedido). 422 com os problemas.` */
	anexosVenda.incluir(req, res);
});
router.get('/:id/anexos/:anexo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `O arquivo do anexo (inline; ?baixar=1 para download). Mesma permissão de consulta do registro.` */
	anexosVenda.abrir(req, res);
});
router.delete('/:id/anexos/:anexo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Remove o anexo do registro. Exige 017.77 (em aberto) ou 019.38 (pedido).` */
	anexosVenda.remover(req, res);
});
router.put('/:id/destacar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Destaca ou retira o destaque { destacar: S|N } (cad_orca.DESTACAR; a listagem realça a linha). Exige 017.43 (orçamento/OS) ou 019.24 (pedido).` */
	acoes.destacar(req, res);
});
router.put('/:id/pronta_entrega', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Marca ou desmarca pronta-entrega { pronta_entrega: S|N } (cad_orca.PRONTA_ENTREGA). Exige 017.19 (orçamento/OS) ou 019.13 (pedido).` */
	acoes.prontaEntrega(req, res);
});
router.post('/:id/aprovacao_cliente', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `"Aprovado pelo cliente": marca a data/hora da aprovação (DATA_APROV/HORA_APROV) do orçamento ou OS em aberto, que continua EA (para virar pedido, POST /:id/aprovar). Grava o log do desktop ("APROVAÇÃO DE ORÇAMENTO DE VENDA - Cód.: N") e a auditoria. Exige 017.26; 409 se já aprovado, fora de "Em aberto" ou contrato.` */
	acoes.aprovarCliente(req, res);
});
router.delete('/:id/aprovacao_cliente', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `"Retirar aprovação": limpa a aprovação do cliente do orçamento ou OS em aberto. Exige 017.26; 409 se não estiver aprovado.` */
	acoes.retirarAprovacaoCliente(req, res);
});
router.post('/:id/solicitar_aprovacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = '"Solicitar aprovação" do orçamento ou OS em aberto (menu da consulta de orçamentos do desktop): o registro recebe o status do parâmetro da empresa "Status de solicitação de aprovação" (STATUS_SOLICITACAO_APROVACAO_ID) e a data da solicitação (DATA_SOLICITACAO_APROVACAO); grava o histórico do registro (hist_orc) com o texto do desktop e a descrição, a linha no Log de status e a auditoria, e avisa no sino os colaboradores com "Receber alertas de pedidos aguardando aprovação" (todos os vendedores ou os da lista "Vendedores com pedido aguardando aprovação"). Corpo: { descricao } (opcional, até 500). Exige 017.81; 422 sem o status no parâmetro da empresa; 409 se já aguarda aprovação, fora de "Em aberto" ou contrato.' */
	require('../../controllers/vendas/pedido_venda_aprovacao').solicitar(req, res);
});
router.delete('/:id/solicitar_aprovacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = '"Cancelar solicitação de aprovação": o orçamento ou OS que aguarda aprovação volta para sem status, a data da solicitação é limpa, o histórico do cancelamento fica no registro e o vendedor é avisado no sino. Corpo: { motivo } (opcional, até 500). Exige 017.82; 409 se o registro não está no status de solicitação de aprovação.' */
	require('../../controllers/vendas/pedido_venda_aprovacao').cancelar(req, res);
});
router.get('/:id/historico_status', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Trocas de status do registro (cad_orca_status e log_status), mais recentes primeiro.` */
	acoes.historicoStatus(req, res);
});
// Cotação de frete por volumes (Datafrete ou manual), como o "Cotação DataFrete" do desktop (433.111/.113/.114)
router.get('/:id/cotacao_frete', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Cotação de frete por volumes do registro: volumes (peso em kg e medidas na unidade da integração), cotação gravada (Datafrete ou manual), dados de frete do pedido, <code>somente_leitura</code> (faturado, baixado, cancelado ou reprovado), <code>permissoes</code> { volumes (433.113), cotar (433.114) } e <code>versao</code> do registro. Exige 433.111.` */
	require('../../controllers/vendas/pedido_venda_cotacao_frete').obter(req, res);
});
router.post('/:id/cotacao_frete/cotar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Cota o frete na Datafrete com os volumes (corpo <code>volumes</code> ou os gravados) e o total dos produtos dividido entre eles; não grava nada. <code>empresa_escolhida</code> quando a API pediu (409 escolher_empresa). Mesma resposta de POST /datafrete/cotar. Exige 433.111 e 433.114.` */
	require('../../controllers/vendas/pedido_venda_cotacao_frete').cotar(req, res);
});
router.put('/:id/cotacao_frete', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Grava os volumes (433.113) e/ou a cotação (433.114): <code>cotacao</code> = { tipo: INTEGRACAO, id_cotacao, opcao, requisicao_json, resposta_json } ou { tipo: MANUAL, transportadora, valor, numero, observacao, previsao }. A cotação também vai para o pedido (transportadora, previsão, valor do frete da API e código da cotação) e, com valor, troca o status para o "frete cotado" da empresa (STATUS_PEDIDO_FRETE_COTADO_ID), grava os históricos e avisa no sino quem tem "Avisar cotação para faturamento". Volumes sem cotação avisam o vendedor. <code>versao</code> opcional (409 se o registro mudou). Devolve a nova <code>versao</code>.` */
	require('../../controllers/vendas/pedido_venda_cotacao_frete').gravar(req, res);
});
router.post('/:id/duplicar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Duplica o registro como orçamento/OS em aberto (itens, parcelas, vendedores). Exige 017.12; 409 com DESABILITAR_DUPLICAR_ORCA = S.` */
	acoes.duplicar(req, res);
});
router.put('/:id/vendedor', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Troca o vendedor { vendedor } em cad_orca, vend_orca e comis_orca (onde era o anterior), no orçamento/OS em aberto ou no pedido (não em cancelado, baixado ou faturado). Exige 019.37 (como o desktop, nas duas fases).` */
	acoes.alterarVendedor(req, res);
});
router.post('/:id/baixar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Baixa manual do pedido (AI/AP/FP -> BM): separação volta a N, grava data/hora da baixa e libera os lotes/séries reservados. Exige 019.12.` */
	acoes.baixar(req, res);
});
const entregaPedido = require('../../controllers/vendas/pedido_venda_reabertura');
router.get('/:id/entrega', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Entrega gravada no pedido: { setor, data, hora, receptor }.` */
	entregaPedido.entrega(req, res);
});
router.put('/:id/entrega', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Informa a entrega do pedido { data, hora (HH:MM), receptor }; receptor vazio desfaz a entrega. Exige 019.17.` */
	entregaPedido.entregar(req, res);
});
router.get('/:id/lotes_series', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Lotes/séries separados e movimentados dos produtos do orçamento, OS ou pedido (lotes_series_orca).` */
	entregaPedido.lotesSeries(req, res);
});
router.post('/:id/reabrir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Reabre o pedido faturado ou baixado (FI/FP/BM -> AI/AP), sem separação. Com nota fiscal válida, o faturado não reabre (409) e o baixado volta a faturado em parte (FP). Exige 019.14.` */
	entregaPedido.reabrir(req, res);
});
const linkPagamento = require('../../controllers/financeiro/link_pagamento_gerar');
router.get('/:id/link_pagamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Dados para gerar o link de pagamento do orçamento, da ordem de serviço ou do pedido (XKEY Pagamentos ou PIX Sicredi), no mesmo formato de <code>GET /contas_receber/:id/link_pagamento</code>. Formas, parcelas e validade vêm do tipo de recebimento do crédito escolhido na integração. Exige 1027.07 (Links de pagamento > Gerar link) e a consulta do registro.` */
	linkPagamento.contextoOrcamento(req, res);
});
router.post('/:id/link_pagamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Gera o link de pagamento do orçamento, da ordem de serviço ou do pedido. <code>valor</code> é o total cobrado (vazio = total do registro). O título nasce já baixado quando o pagamento é confirmado. Só orçamentos, ordens de serviço e pedidos; 409 para cancelado, reprovado, faturado por completo ou baixado (nesses, o link sai pelo título em Recebimentos); 409 se já houver link aguardando. Exige 1027.07.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { forma: 'gateway', cliente: { nome: 'Cliente', documento: '000.000.000-00', email: 'cliente@exemplo.com.br', celular: '(47) 99999-0000', nascimento: '1990-01-31' }, metodos: ['PIX', 'CREDITO'], parcelas_cartao: 3, juros: 0, desconto: 0, valor: 150.00 } } */
	linkPagamento.gerarOrcamento(req, res);
});
const linkOrcamento = require('../../controllers/vendas/orcamento_link');
router.get('/:id/link', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Link online do orçamento/pedido para o cliente: situação (sem o código) — validade, último envio, primeiro e último acesso e número de acessos. Exige 017.09 (orçamento) ou 019.08 (pedido).` */
	linkOrcamento.situacao(req, res);
});
router.post('/:id/link', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Link online do orçamento/pedido <code>{ novo }</code>: devolve o link ativo (ou gera um, se não houver ou com <code>novo</code>; o novo encerra o anterior). O código (<code>link.codigo</code>) é cifrado pelo front com o CNPJ para montar <code>&lt;front&gt;/orcamento/&lt;código&gt;</code>. Só orçamentos (tipo 1 e 2) e pedidos; 422 para OS, contrato, devolução, cancelado, reprovado ou orçamento vencido. Validade: a do orçamento, com teto em <code>orcamento_validade_link_dias</code> da empresa. Exige 017.09/019.08.` */
	linkOrcamento.obter(req, res);
});
router.post('/:id/link/envio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Registra o envio do link online <code>{ canal: C (copiado) | W (WhatsApp Web), para }</code>. Exige 017.09/019.08.` */
	linkOrcamento.envio(req, res);
});
router.post('/:id/link/whatsapp', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Envia o link online pelo XKEYchat da empresa <code>{ link, para, mensagem }</code> (fila de envios, origem orçamento; respeita o "não receber WhatsApp" do cliente). Sem o XKEYchat ativo: 409 com <code>sem_xkeychat</code>.` */
	linkOrcamento.whatsapp(req, res);
});
router.post('/:id/link/revogar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Encerra o link online do registro. Exige 017.09/019.08.` */
	linkOrcamento.revogar(req, res);
});
router.get('/:id/link/acessos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Acessos ao link online do registro (data e hora, IP, navegador e ação: abriu ou baixou o PDF), os 200 mais recentes.` */
	linkOrcamento.acessos(req, res);
});
router.post('/:id/email', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = 'Envia o registro por e-mail <code>{ email, anexo, link }</code> (até 5 endereços; sem e-mail, o do cliente) pela conta do vendedor ou da empresa (regra do colaborador e <code>EMAIL_VENDEDOR_ORCAMENTO</code> da empresa), com o assunto da empresa; <code>link</code> é o link online do orçamento. 422 com <code>sem_conta</code> quando não há conta de e-mail configurada. Exige a permissão de imprimir do desktop: 017.09 (orçamento, OS e contrato em aberto) ou 019.08 (pedido); sem ela, 403 com o caminho. 502 se o envio falhar.' */
	acoes.email(req, res);
});
router.get('/:id/relatorio_ambiente', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Dados do relatório "por ambiente / contato" do registro (o "Visualizar (Ambiente/Contato)" do desktop): cabeçalho (cliente, contato, vendedor, forma de pagamento e totais), empresa do registro, ambientes usados nos itens e os itens agrupados com o subtotal de cada grupo. Parâmetros: <code>agrupar</code> = ambiente (padrão), produto ou contato; <code>ordem</code> = nome (padrão), codigo ou personalizado (só por ambiente, com <code>ambientes</code> = códigos na ordem desejada; os que faltarem vão para o fim, por nome). Exige a permissão de imprimir do desktop: 017.09 (orçamento, OS e contrato em aberto) ou 019.08 (pedido); sem ela, 403 com o caminho. 404 para registro não liberado.` */
	/* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', enum: ['ambiente', 'produto', 'contato'] } */
	/* #swagger.parameters['ordem'] = { in: 'query', type: 'string', enum: ['nome', 'codigo', 'personalizado'] } */
	/* #swagger.parameters['ambientes'] = { in: 'query', type: 'string', description: 'Códigos dos ambientes na ordem personalizada, separados por vírgula' } */
	acoes.relatorioAmbiente(req, res);
});
router.get('/:id/comissao_marketplace', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Demonstrativo da comissão marketplace do pedido (só leitura, como o "Comissão Marketplace..." do desktop): quadro do pedido (valor de venda e frete), comissões e tarifas com a origem de cada linha (regra, planilha do desktop, lançamento manual ou planilha importada na web; a planilha vale sobre a regra, que aparece como previsto), quadro do frete, custo (quantidade × custo médio), resultado e margem. Exige 696.01 e a consulta do registro; 404 para registro não liberado.` */
	acoes.comissaoMarketplace(req, res);
});

/* Vendas > Contratos (TIPO 4): ações próprias do contrato (controllers/vendas/contrato_venda.js e contrato_assinatura.js) */
const contratos = require('../../controllers/vendas/contrato_venda');
const assinatura = require('../../controllers/vendas/contrato_assinatura');
router.get('/contratos/parametros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Regras da tela de contratos para a empresa <code>filial</code>: <code>proporcional</code> (PARCELA_PROPORCIONAL_CONTRATO), <code>prazo_aviso</code> (PRAZO_AVISO_VENCIMENTO_CONTRATO), <code>criar_titulos_ao_aprovar</code> (empresas.CRIAR_PARCELA_APROVAR_CONTRATO), <code>educacao</code> (empresa Educação: só consulta) e as permissões das ações.` */
	contratos.parametrosTela(req, res);
});
router.post('/contratos/parcelas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Gera (sem gravar) as parcelas do contrato pela vigência { inicio, fim, periodicidade (Q/M/B/T/S/A), dia, dia2 (quinzenal), dia_limite, valor, tipo_receb, filial }, como o desktop: cada parcela vale o valor do contrato; com PARCELA_PROPORCIONAL_CONTRATO = S, a primeira e a última são proporcionais. 422 com a lista dos problemas.` */
	contratos.simularParcelas(req, res);
});
router.get('/contratos/motivos_cancelamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Motivos do cadastro de motivos de cancelamento de contrato (motivo_cancelamento_contrato).` */
	contratos.motivosCancelamento(req, res);
});
router.get('/contratos/carne', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Carnê de pagamento de até 10 contratos (<code>ids</code> separados por vírgula), do módulo Pedagógico: parcelas com título sem nada pago (vencimento, valor, bônus de pontualidade), aluno, responsável e empresa. <code>sem_parcelas</code> lista os contratos sem parcela em aberto (422 se nenhum tiver). Exige 017.08 (em aberto) ou 019.07 (finalizado).` */
	contratos.carne(req, res);
});
router.post('/contratos/reajuste/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Prévia do reajuste { ids, percentual, indice, a_partir_de }: por contrato, o valor antes/depois, as parcelas e os títulos em aberto que mudam e os que ficam (pagos, em remessa, faturados). Exige 017.84.` */
	contratos.reajustePrevia(req, res);
});
router.post('/contratos/reajuste', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Reajusta os contratos { ids, percentual, indice, a_partir_de }: itens e valor do contrato, parcelas a vencer e títulos em aberto ligados a elas (pagos não mudam). Tudo ou nada (409 com <code>bloqueados</code>). Grava ULTIMO_REAJUSTE, o histórico, a observação e a auditoria. Exige 017.84.` */
	contratos.reajustar(req, res);
});
router.post('/contratos/assinatura/retorno/:chave', assinatura.lerFormulario, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Retorno (webhook) da plataforma de assinatura eletrônica, sem login: a chave secreta da URL é de cada envio. D4Sign (cadastrado no envio por POST /documents/{uuid}/webhooks; form-data, urlencoded ou JSON): <code>uuid</code>, <code>type_post</code> (1 finalizado → ASSINADO, 3 cancelado → CANCELADO, 2 e-mail não entregue e 4 um signatário assinou → só a mensagem), <code>message</code>, <code>email</code>; o uuid precisa ser o do envio (409). XKEY Assinatura: { document_key, status }. Idempotente (retorno repetido não grava de novo); com ALTERA_STATUS = S na integração D4Sign, ASSINADO troca o status do contrato para STATUS_ASSINATURA_CONCLUIDA. Resposta só { ok }.` */
	assinatura.retorno(req, res);
});
router.get('/:id/contrato/titulos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Parcelas do contrato com o título a receber gerado e a situação dele (sem título, aberto, vencido, parcial, baixado).` */
	contratos.titulos(req, res);
});
router.get('/:id/contrato/impressao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Dados do PDF do contrato (empresa, partes, vigência, itens, parcelas, representante e testemunhas). Exige 017.08 (em aberto) ou 019.07 (finalizado).` */
	contratos.impressao(req, res);
});
router.post('/:id/contrato/aprovar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Aprova o contrato em aberto, como o desktop (continua EA); com CRIAR_PARCELA_APROVAR_CONTRATO = S na empresa gera um título a receber por parcela, sem repetir (409 se já gerados). Com o módulo Pedagógico os títulos saem em <code>/contrato/autorizar</code>. { plano } = plano financeiro dos títulos. Exige 017.26.` */
	contratos.aprovar(req, res);
});
router.post('/:id/contrato/autorizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Autoriza o pedido de faturamento do contrato em aberto (módulo Pedagógico): vira pedido (AI) e, com CRIAR_PARCELA_APROVAR_CONTRATO = S, gera um título por parcela sem título, com o plano e o centro de custo da condição da parcela; { plano } vale para as parcelas sem condição. Para desfazer, use <code>POST /pedidos_venda/{id}/estornar</code>. Exige 017.11.` */
	contratos.autorizar(req, res);
});
router.post('/:id/contrato/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Cancela o contrato { motivo_id, motivo, data, plano, multa: { valor, vencimento, tipo_receb, parcelas } } numa transação: apaga os títulos em aberto, grava o motivo, inclui a multa e marca CA. 409 com título em remessa/agrupado. Exige 019.25.` */
	contratos.cancelar(req, res);
});
router.post('/:id/contrato/adendo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Inclui um adendo (CODIGO_ORCAMENTO_PAI) { itens, parcelas, partes, observacoes } (o que copiar). 409 para adendo de adendo. Exige 017.12.` */
	contratos.adendo(req, res);
});
router.post('/:id/contrato/renovar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Renova o contrato { inicio, fim, percentual, indice, gerar_titulos, plano }: novo contrato ligado pela ASSINATURA_ORIGEM_ID, com as parcelas da nova vigência; o anterior fica RENOVADO. Exige 017.85.` */
	contratos.renovar(req, res);
});
router.get('/:id/contrato/assinatura', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Situação e histórico da assinatura eletrônica do contrato, a plataforma ativa (sem segredos) e os signatários sugeridos.` */
	assinatura.consultar(req, res);
});
router.post('/:id/contrato/assinatura', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Envia o PDF do contrato { pdf (base64), signatarios: [{ nome, email, celular }] } para a plataforma da empresa (XKEY Assinatura ou D4Sign). D4Sign: cofre (GET /safes), upload, webhook do documento (com ASSINATURA_RETORNO_URL), createlist e sendtosigner, com tokenAPI/cryptKey. Com SALVA_CONTRATO = S guarda o PDF enviado (assinatura_eletronica.CONTRATO_B64) e, com ALTERA_STATUS = S (D4Sign), troca o status do contrato para STATUS_SOLICITACAO_ASSINATURA, como o desktop. Fora do endereço local só com ASSINATURA_LIBERADA=S no servidor. Exige 017.86.` */
	assinatura.enviar(req, res);
});
router.post('/:id/contrato/assinatura/reenviar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Reenvia o lembrete aos signatários. D4Sign: POST /documents/{uuid}/resend { email, key_signer } para cada signatário que ainda não assinou (lidos em GET /documents/{uuid}/list); a D4Sign limita o intervalo entre reenvios (1, 5, 30 e depois 60 minutos). Exige 017.86.` */
	assinatura.reenviar(req, res);
});
router.post('/:id/contrato/assinatura/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Cancela a solicitação de assinatura (D4Sign: POST /documents/{uuid}/cancel { comment }; XKEY: /requests/cancelled). Exige 017.86.` */
	assinatura.cancelar(req, res);
});
router.post('/:id/contrato/assinatura/atualizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Consulta a situação da assinatura na plataforma (D4Sign GET /documents/{uuid}: fase 4 finalizado ou 5 arquivado → ASSINADO, 6 → CANCELADO; a XKEY Assinatura depende do retorno). Com ASSINADO aplica o status automático da integração.` */
	assinatura.atualizar(req, res);
});
router.get('/:id/contrato/assinatura/documento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `PDF do contrato assinado { nome, pdf (base64) }, baixado na hora da D4Sign (POST /documents/{uuid}/download → link temporário). Só para contrato com a assinatura concluída (409). Exige a consulta do contrato.` */
	assinatura.documento(req, res);
});

/* Assinatura eletrônica de contratos, orçamentos e pedidos de venda (menu "Assinatura Eletrônica" de ORCAMENTOS.pas) */
router.get('/assinatura/ativa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Se alguma empresa liberada ao usuário tem a assinatura eletrônica ligada (XKEY Assinatura ou D4Sign): { ativa, empresas }. Orçamentos e pedidos só mostram o item "Assinatura eletrônica" com ela ativa, como o desktop.` */
	assinatura.ativa(req, res);
});
router.get('/:id/assinatura', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Situação e histórico da assinatura eletrônica do contrato, orçamento ou pedido de venda: registro { codigo, tipo, nome }, plataforma ativa na empresa do registro (sem segredos; D4Sign com escolhe_cofre e os padrões cofre_padrao/pasta_padrao), atual, historico, desktop (último envio feito pelo SAX desktop que não passou pelo SAX Web, ou null), sugeridos (cliente — no orçamento/pedido o e-mail do destinatário primeiro — e responsável financeiro) e pode_enviar (017.86). Mesmas regras de leitura do GET /pedidos_venda/:id; devolução responde 409.` */
	assinatura.consultar(req, res);
});
router.get('/:id/assinatura/cofres', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `D4Sign: cofres da conta (GET /safes) e as pastas (GET /folders/{cofre}/find) do cofre pedido em ?cofre= ou, sem ele, do cofre padrão da empresa (Integrações > D4Sign) ou do primeiro. Resposta { cofres: [{ uuid, nome }], pastas: [{ uuid, nome }], cofre, pasta, cofre_padrao, pasta_padrao }. 409 sem a D4Sign ativa na empresa do registro. Exige 017.86.` */
	assinatura.cofres(req, res);
});
router.post('/:id/assinatura', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Envia o PDF do contrato, orçamento ou pedido { pdf (base64), signatarios: [{ nome, email, celular }], cofre, pasta } para a plataforma da empresa (XKEY Assinatura ou D4Sign). D4Sign: o cofre e a pasta (uuid) escolhidos ou, vazios, os padrões da empresa (sem padrão, o primeiro cofre, sem pasta); depois upload (com uuid_folder), webhook do documento (com ASSINATURA_RETORNO_URL), createlist e sendtosigner. Grava contrato_assinatura e, para o desktop, arquivos_upload (com COFRE/PASTA quando a base tem as colunas) e assinatura_eletronica (com SALVA_CONTRATO = S, o PDF). Com ALTERA_STATUS = S (D4Sign) troca o status para STATUS_SOLICITACAO_ASSINATURA (log_status), como o desktop. Cancelado ou reprovado: 409. Exige 017.86.` */
	assinatura.enviar(req, res);
});
router.post('/:id/assinatura/reenviar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Reenvia o lembrete aos signatários que ainda não assinaram (D4Sign: POST /documents/{uuid}/resend; XKEY: /reminders/email). Exige 017.86.` */
	assinatura.reenviar(req, res);
});
router.post('/:id/assinatura/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Cancela a solicitação de assinatura (D4Sign: POST /documents/{uuid}/cancel; XKEY: /requests/cancelled). Exige 017.86.` */
	assinatura.cancelar(req, res);
});
router.post('/:id/assinatura/atualizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Consulta a situação da assinatura na plataforma (D4Sign GET /documents/{uuid}: 4 ou 5 → ASSINADO, 6 → CANCELADO). Com ASSINADO aplica o status automático da integração (STATUS_ASSINATURA_CONCLUIDA).` */
	assinatura.atualizar(req, res);
});
router.get('/:id/assinatura/documento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `PDF assinado { nome, pdf (base64) }, baixado na hora da D4Sign. Só com a assinatura concluída (409).` */
	assinatura.documento(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Registro com cliente, entrega, produtos, serviços, parcelas, observações, histórico de status (log_status), se já tem algo faturado ou separado, a oportunidade do CRM que o gerou (<code>crm</code>, <code>crm_descricao</code>) e as permissões do usuário. Exige a permissão de consulta da tela em que o registro aparece.` */
    pedidos.read(req, res);
});

router.post('/:id/aprovar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `"Finalizar (converter em pedido)" de um orçamento, OS ou contrato em aberto (EA -> AI), pela grid ou pela visualização: a mesma rotina do PUT com <code>finalizar</code> (sem mudar o registro), com as mesmas conferências do "Salvar e finalizar" — itens, transação, parcelas × total (422 com a lista), regras dos parâmetros, preço mínimo e desconto máximo do vendedor (422 com <code>codigo</code>=autorizacao_desconto; o corpo aceita <code>autorizacao_desconto</code> de POST /pedidos_venda/autorizacao_desconto) — e o recálculo dos impostos. Travas do orçamento e da OS: cliente bloqueado, validade vencida e falta de estoque (422 com <code>codigo</code>=confirmar_travas e <code>confirmacoes</code> quando o usuário pode confirmar; mande de novo com <code>confirmacoes</code>: [chaves]). Grava a data/hora do pedido e da aprovação. Exige 017.11 (Finalizar), não a 017.06. 409 fora de "Em aberto".` */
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
    /* #swagger.description = `Estorna um pedido aprovado (AI/AP -> EA) que não tenha nada faturado. <code>motivo</code> obrigatório ("Motivo do estorno : ..." em obs_orc, como o desktop). Contrato com o módulo Pedagógico ativo: exclui os títulos em aberto dele, e responde 409 se algum estiver pago, em remessa, com boleto registrado ou agrupado. Exige 019.06 e, se já houve separação, 019.31.` */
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

/* Laudo técnico e janelas de produtos/serviços (controllers/vendas/pedido_venda_laudo.js) */
const laudo = require('../../controllers/vendas/pedido_venda_laudo');
router.get('/:id/laudo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Laudo técnico do registro (laudo_orca: técnico, data, hora e descrição; null quando não há), as fotos (fotos_laudo, sem o conteúdo), onde as fotos ficam (parâmetro GRAVAR_FOTO), dados do registro para o cabeçalho e as <code>permissoes</code> gravar (017.45) e imprimir (017.46). Com <code>impressao=1</code> (relatório do laudo) exige também 017.46 e traz a <code>empresa</code> do registro para o cabeçalho. Exige 017.44 e a consulta da tela do registro; 404 para registro não visível.` */
    laudo.ler(req, res);
});
router.put('/:id/laudo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava o laudo técnico { tecnico, data (aaaa-mm-dd), hora (hh:mm), descricao }: altera o existente ou inclui. Técnico obrigatório (cad_vend); 422 com a lista dos problemas. Exige 017.45; registra na auditoria do registro.` */
    laudo.gravar(req, res);
});
router.post('/:id/laudo/fotos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui uma foto no laudo (multipart, campo <code>foto</code>, até 5 MB; JPG, ou JPG/PNG com as fotos na pasta), gravada conforme o parâmetro GRAVAR_FOTO (no banco ou na pasta de fotos do desktop como LAUDO-<OS>-<seq>). 409 sem o laudo gravado. Exige 017.45.` */
    laudo.fotoEnviar(req, res);
});
router.put('/:id/laudo/fotos/ordem', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = 'Nova ordem das fotos do laudo { ordem: [códigos] } (renumera SEQ 1, 2, 3...). Exige 017.45.' */
    laudo.fotoOrdenar(req, res);
});
router.put('/:id/laudo/fotos/:foto', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Descrição de uma foto do laudo { descricao } (até 50 caracteres). Exige 017.45.` */
    laudo.fotoAlterar(req, res);
});
router.delete('/:id/laudo/fotos/:foto', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = 'Remove uma foto do laudo (o arquivo gravado pelo SAX Web também sai) e renumera as demais. Exige 017.45.' */
    laudo.fotoRemover(req, res);
});
router.get('/:id/laudo/fotos/:foto/imagem', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Imagem de uma foto do laudo (do banco ou da pasta de fotos). Aceita <code>?largura=</code> (miniatura) e ETag/304. Exige 017.44.` */
    laudo.imagem(req, res);
});
router.get('/:id/itens', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Todos os produtos (<code>tipo</code>=produtos, padrão) ou serviços (<code>tipo</code>=servicos) do registro, com quantidade, unitário, desconto, total, separado/executado, faturado e pendente; em aberto (até 60 produtos), o estoque atual e o disponível no setor do item. Como o desktop: produtos 017.17 em aberto e 019.11 nos pedidos; serviços 019.11.` */
    laudo.itens(req, res);
});

module.exports = router;
