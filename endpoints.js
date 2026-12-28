module.exports = function (app) {

    // Senhas, tokens e chaves de integrações nunca saem nas respostas (ver utils/credenciais.js)
    app.set('json replacer', require('./utils/credenciais').replacer);

    //Auth
    app.use('/', require('./routes/index'));
    app.use('/auth', require('./routes/auth'));

    // auxiliares
    app.use('/prod_setor', require('./routes/auxiliares/prod_setor.js'));
    app.use('/expedicao_volumes', require('./routes/auxiliares/expedicao_volumes.js'));
    app.use('/prod_engenharia', require('./routes/auxiliares/prod_engenharia.js'));
    app.use('/dashboard_competence', require('./routes/financeiro/dashboard_competence.js'));
    app.use('/dashboard_caixa', require('./routes/financeiro/dashboard_caixa.js'));
    app.use('/fluxo_caixa_realizado', require('./routes/financeiro/fluxo_caixa_realizado'));
    app.use('/fluxo_caixa', require('./routes/financeiro/fluxo_caixa'));
    app.use('/painel_financeiro', require('./routes/financeiro/painel_financeiro'));
    app.use('/analise_contas_receber', require('./routes/financeiro/analise_contas_receber'));
    app.use('/analise_contas_pagar', require('./routes/financeiro/analise_contas_pagar'));
    app.use('/analise_cartoes', require('./routes/financeiro/analise_cartoes'));
    app.use('/fotos_exped', require('./routes/auxiliares/fotos_exped.js'));
    app.use('/fichas_termo', require('./routes/auxiliares/fichas_termo.js'));
    app.use('/fichas_termo_itens', require('./routes/auxiliares/fichas_termo_itens.js'));

    //geral
    app.use('/grupo', require('./routes/geral/grupo'));
    app.use('/subgrupo', require('./routes/geral/subgrupo'));
    app.use('/pag_ini_usuario', require('./routes/geral/pag_ini_usuario'));
    app.use('/log_alteracao', require('./routes/geral/log_alteracao'));
    // Atualizar banco de dados de todas as empresas (scripts do desktop; tela de empresas do Acesso restrito)
    app.use('/atualizar_banco', require('./routes/geral/atualizar_banco'));
    // Implantação de cliente novo (cria os bancos do prefixo e cadastra a empresa; chamada pelo portal, com segredo de serviço)
    app.use('/implantacao', require('./routes/geral/implantacao'));
    app.use('/notificacao', require('./routes/geral/notificacao'));
    app.use('/geral/departamento', require('./routes/geral/departamento'));
    app.use('/marca', require('./routes/geral/marca'));
    app.use('/categoria', require('./routes/geral/categoria'));
    app.use('/cliente', require('./routes/geral/cliente'));
    app.use('/cliente_contato', require('./routes/geral/cliente_contato'));
    app.use('/aniversariante', require('./routes/geral/aniversariante'));
    //app.use('/tipo_pedido', require('./routes/geral/tipo_pedido'));
    app.use('/grupo_usuario', require('./routes/geral/grupo_usuario'));
    app.use('/rede_grupo', require('./routes/geral/rede_grupo'));
    app.use('/class_fiscal', require('./routes/geral/class_fiscal'));
    app.use('/camex', require('./routes/geral/camex'));
    app.use('/carac_grade', require('./routes/geral/carac_grade'));
    app.use('/caracteristica', require('./routes/geral/caracteristica'));
    app.use('/grade', require('./routes/geral/grade'));
    app.use('/projeto', require('./routes/geral/projeto'));
    app.use('/projeto_atividade', require('./routes/geral/projeto_atividade'));
    app.use('/projeto_tarefa', require('./routes/geral/projeto_tarefa'));
    app.use('/projeto_apontamento', require('./routes/geral/projeto_apontamento'));
    app.use('/colaborador_custo_hora', require('./routes/geral/colaborador_custo_hora'));
    app.use('/colaborador_jornada', require('./routes/geral/colaborador_jornada'));
    app.use('/projeto_cronograma', require('./routes/geral/projeto_cronograma'));
    app.use('/projeto_carga', require('./routes/geral/projeto_carga'));
    app.use('/regiao', require('./routes/geral/regiao'));
    // Editora > Cadastro: tipos de periódico (401), periodicidades (402) e periódicos (403)
    app.use('/editora/tipo_periodico', require('./routes/editora/tipo_periodico'));
    app.use('/editora/periodicidade', require('./routes/editora/periodicidade'));
    app.use('/editora/periodico', require('./routes/editora/periodico'));
    app.use('/editora/midia', require('./routes/editora/midia'));
    // Editora: contratos (017/019), direitos autorais (475 e 476), relatórios gerenciais (017.08 e 017.64) e parâmetros gerais (460)
    app.use('/editora/contratos', require('./routes/editora/contratos'));
    app.use('/editora/apuracao_direitos', require('./routes/editora/apuracao_direitos'));
    app.use('/editora/comissao_direitos', require('./routes/editora/comissao_direitos'));
    app.use('/editora/relatorio_contratos', require('./routes/editora/relatorio_contratos'));
    app.use('/editora/exportar_contratos', require('./routes/editora/exportar_contratos'));
    app.use('/editora/parametros', require('./routes/editora/parametros'));
    app.use('/subregiao', require('./routes/geral/subregiao'));
    app.use('/tagliari_planilha', require('./routes/geral/tagliari_planilha'));
    app.use('/veiculos', require('./routes/geral/veiculos'));
    app.use('/marca_veic', require('./routes/geral/marca_veic'));
    app.use('/ambiente', require('./routes/geral/ambiente'));
    app.use('/garantia', require('./routes/geral/garantia'));
    app.use('/centro_distribuicao', require('./routes/geral/centro_distribuicao'));
    app.use('/parametros_api', require('./routes/geral/parametros_api'));
    app.use('/regra_iss', require('./routes/geral/regra_iss'));
    app.use('/regra_fcp', require('./routes/geral/regra_fcp'));
    app.use('/regra_ipi', require('./routes/geral/regra_ipi'));
    app.use('/regra_cofins', require('./routes/geral/regra_cofins'));
    // Simulação, vigência e aprovação das regras de imposto (services/geral/regra_alteracao)
    app.use('/regra_imposto', require('./routes/geral/regra_imposto'));
    app.use('/regra_icms', require('./routes/geral/regra_icms'));
    app.use('/regra_ibscbs', require('./routes/geral/regra_ibscbs'));
    app.use('/regra_cfop', require('./routes/geral/regra_cfop'));
    app.use('/regra_contribprev', require('./routes/geral/regra_contribprev'));
    app.use('/regra_icms_cte', require('./routes/geral/regra_icms_cte'));
    app.use('/regra_pis_cofins_cte', require('./routes/geral/regra_pis_cofins_cte'));
    app.use('/item_lista_servico', require('./routes/geral/item_lista_servico'));
    app.use('/item_servico_nbs', require('./routes/geral/item_servico_nbs'));
    app.use('/lote_pedido', require('./routes/vendas/lote_pedido'));
    app.use('/ordem_faturamento', require('./routes/vendas/ordem_faturamento'));
    app.use('/impressao_pedido_lote', require('./routes/vendas/impressao_pedido_lote'));
    app.use('/impressao_faturamento', require('./routes/vendas/impressao_faturamento'));
    app.use('/mapa_carga', require('./routes/vendas/mapa_carga'));
    app.use('/notas_qive', require('./routes/vendas/notas_qive'));
    app.use('/nfse_qive', require('./routes/vendas/nfse_qive'));
    app.use('/consulta_cte', require('./routes/vendas/consulta_cte'));
    app.use('/cte_qive', require('./routes/vendas/cte_qive'));
    app.use('/precode', require('./routes/integracao/precode'));
    app.use('/mercos', require('./routes/integracao/mercos'));
    app.use('/guia_icms_st', require('./routes/vendas/guia_icms_st'));
    app.use('/ranqueamento_vendas', require('./routes/vendas/ranqueamento_vendas'));
    app.use('/agenda', require('./routes/vendas/agenda'));
    app.use('/planilha_servicos', require('./routes/vendas/planilha_servicos'));
    app.use('/importacao_produtos', require('./routes/vendas/importacao_produtos'));
    app.use('/parametros_gestao_vendas', require('./routes/vendas/parametros_gestao_vendas'));
    app.use('/gestao_vendas', require('./routes/vendas/gestao_vendas'));
    app.use('/pre_lista_postagem', require('./routes/vendas/pre_lista_postagem'));
    app.use('/pesagem', require('./routes/vendas/pesagem'));
    app.use('/separacao_faturamento', require('./routes/vendas/separacao_faturamento'));
    app.use('/conta_corrente_vendedor', require('./routes/vendas/conta_corrente_vendedor'));
    app.use('/controle_sucata', require('./routes/vendas/controle_sucata'));
    app.use('/nota_debito_antecipacao', require('./routes/vendas/nota_debito_antecipacao'));
    app.use('/xkey_marketplace', require('./routes/geral/xkey_marketplace'));
    app.use('/acerto_ambulante', require('./routes/vendas/acerto_ambulante'));
    app.use('/relatorio_cte', require('./routes/vendas/relatorio_cte'));
    app.use('/tipo_lancamento_comissao', require('./routes/vendas/tipo_lancamento_comissao'));
    app.use('/regra_comissao_marketplace', require('./routes/vendas/regra_comissao_marketplace'));
    app.use('/gestao_comissao_marketplace', require('./routes/vendas/gestao_comissao_marketplace'));
    app.use('/otimizacao', require('./routes/vendas/otimizacao'));
    app.use('/relatorio_mdfe', require('./routes/vendas/relatorio_mdfe'));
    app.use('/exportacao_lote', require('./routes/vendas/exportacao_lote'));
    app.use('/relatorio_faturamentos', require('./routes/vendas/relatorio_faturamentos'));
    app.use('/tabela_anp', require('./routes/geral/tabela_anp'));
    app.use('/tabela_cest', require('./routes/geral/tabela_cest'));
    app.use('/status_ordem_servico', require('./routes/vendas/status_ordem_servico'));
    app.use('/tipo_servico', require('./routes/geral/tipo_servico'));
    app.use('/receita_gnre', require('./routes/geral/receita_gnre'));
    app.use('/produto_gnre', require('./routes/geral/produto_gnre'));
    app.use('/detalhamento_gnre', require('./routes/geral/detalhamento_gnre'));
    app.use('/campo_extra_gnre', require('./routes/geral/campo_extra_gnre'));
    app.use('/documento_gnre', require('./routes/geral/documento_gnre'));
    app.use('/modelo_veic', require('./routes/geral/modelo_veic'));
    app.use('/tipo_veiculos', require('./routes/geral/tipo_veiculo'));
    app.use('/motorista', require('./routes/geral/motorista'));
    app.use('/motorista_veiculo', require('./routes/geral/motorista_veiculo'));
    app.use('/transacoes', require('./routes/geral/transacoes'));

    //financeiro
    app.use('/alcadas', require('./routes/financeiro/alcada'));
    app.use('/pagamento_remessa', require('./routes/financeiro/pagamento_remessa'));
    app.use('/centro_custo', require('./routes/financeiro/centro_custo'));
    app.use('/credito_cliente', require('./routes/financeiro/credito_cliente'));
    app.use('/cotacao_sucata', require('./routes/financeiro/cotacao_sucata'));
    app.use('/despesa_viagem', require('./routes/financeiro/despesa_viagem'));
    app.use('/solicitacao_viagem', require('./routes/financeiro/solicitacao_viagem'));
    app.use('/sistema_folha', require('./routes/financeiro/sistema_folha'));
    app.use('/vencimento_desconto', require('./routes/financeiro/vencimento_desconto'));
    app.use('/holerite', require('./routes/financeiro/holerite'));
    app.use('/indice_financeiro', require('./routes/financeiro/indice_financeiro'));
    app.use('/feriado', require('./routes/financeiro/feriado'));
    app.use('/cartao_bandeira', require('./routes/financeiro/cartao_bandeira'));
    app.use('/link_pagamento', require('./routes/financeiro/link_pagamento'));
    app.use('/desconto_duplicata', require('./routes/financeiro/desconto_duplicata'));
    app.use('/credito_fornecedor', require('./routes/financeiro/credito_fornecedor'));
    // Financeiro > Cartões corporativos (cartões, compras e faturas do cartão de crédito da empresa)
    app.use('/cartao_corporativo', require('./routes/financeiro/cartao_corporativo'));
    app.use('/banco', require('./routes/financeiro/banco'));
    app.use('/plano_financeiro', require('./routes/financeiro/plano_financeiro'));
    // Contábil e Escrita > Plano contábil (copiado do plano financeiro quando o plano é idêntico)
    app.use('/plano_contabil', require('./routes/contabil/plano_contabil'));
    app.use('/plano_contabil_receita', require('./routes/contabil/plano_contabil_receita'));
    app.use('/forma_pagamento', require('./routes/financeiro/forma_pagamento'));
    app.use('/tipo_recebimento', require('./routes/financeiro/tipo_recebimento'));
    app.use('/tabela_precos', require('./routes/financeiro/tabela_preco'));
    // Documentos do Gerenciador (PDFs, e-mail não fiscal, tributos, informações fiscais, impostos via XML): antes do
    // router principal, para o GET /:id dele não capturar /informacoes_fiscais
    app.use('/faturamentos', require('./routes/financeiro/faturamento_documentos.js'));
    app.use('/faturamentos', require('./routes/financeiro/faturamentos.js'));
    app.use('/contas_receber', require('./routes/financeiro/contas_receber.js'));
    app.use('/relatorio_recebimentos', require('./routes/financeiro/relatorio_recebimentos'));
    app.use('/relatorio_pagamentos', require('./routes/financeiro/relatorio_pagamentos'));
    app.use('/relatorio_rateios', require('./routes/financeiro/relatorio_rateios'));
    app.use('/analise_centro_custo', require('./routes/financeiro/analise_centro_custo'));
    // Transação de pagamentos com recebimentos (encontro de contas; baixa pelo serviço único services/financeiro/baixa)
    app.use('/transacao_recebimento', require('./routes/financeiro/transacao_recebimento'));
    app.use('/cobranca', require('./routes/financeiro/cobranca.js'));
    // Cobrança registrada pelo SAX Web (motor único de cobrança: services/financeiro/cobranca_bancaria)
    app.use('/cobranca_bancaria', require('./routes/financeiro/cobranca_bancaria'));
    // Remessas e retornos CNAB 240 da cobrança registrada (consultas da tela Remessas de cobrança)
    app.use('/cobranca_remessas', require('./routes/financeiro/cobranca_remessas'));
    app.use('/modelo_carta', require('./routes/financeiro/modelo_carta'));
    app.use('/documento_modelo', require('./routes/geral/documento_modelo'));
    app.use('/contas_pagar', require('./routes/financeiro/contas_pagar.js'));
    app.use('/cheque_pagar', require('./routes/financeiro/cheque_pagar.js'));
    app.use('/talao_cheque', require('./routes/financeiro/talao_cheque.js'));
    app.use('/cheque_emitido', require('./routes/financeiro/cheque_emitido'));
    app.use('/conciliacao_bancaria', require('./routes/financeiro/conciliacao_bancaria.js'));
    app.use('/lancamento_conta_corrente', require('./routes/financeiro/lancamento_conta_corrente.js'));
    app.use('/cheque_receber', require('./routes/financeiro/cheque_receber.js'));
    app.use('/cheque_recebido', require('./routes/financeiro/cheque_recebido'));
    app.use('/deposito_cheque', require('./routes/financeiro/deposito_cheque'));
    app.use('/cenario', require('./routes/financeiro/cenario'));
    app.use('/previsto_realizado', require('./routes/financeiro/previsto_realizado'));
    app.use('/ferias', require('./routes/financeiro/ferias'));
    app.use('/desconto_cheque', require('./routes/financeiro/desconto_cheque'));
    app.use('/cartao_receber', require('./routes/financeiro/cartao_receber.js'));
    app.use('/cartoes_recebidos', require('./routes/financeiro/cartoes_recebidos'));
    app.use('/cartoes', require('./routes/financeiro/cartoes.js'));
    app.use('/contas_movimento', require('./routes/financeiro/contas_movimento.js'));
    app.use('/conciliacao_cartao', require('./routes/financeiro/conciliacao_cartao.js'));
    app.use('/conciliacao_marketplace', require('./routes/financeiro/conciliacao_marketplace.js'));
    app.use('/mv_conta', require('./routes/financeiro/mv_conta.js'));
    app.use('/mvto_tributo', require('./routes/financeiro/mvto_tributo.js'));
    app.use('/dashboard_permissoes', require('./routes/financeiro/dashboard_permissoes.js'));
    app.use('/dre_variavel', require('./routes/financeiro/dre_variavel.js'));
    app.use('/dre_modelo', require('./routes/financeiro/dre_modelo.js'));
    app.use('/caixa_balcao', require('./routes/financeiro/caixa_balcao.js'));
    app.use('/baixa_titulos', require('./routes/financeiro/baixa_titulos.js'));
    app.use('/agrupamento_titulos', require('./routes/financeiro/agrupamento_titulos.js'));
    app.use('/recalculo', require('./routes/financeiro/recalculos.js'));
    app.use('/recibo_avulso', require('./routes/financeiro/recibo_avulso.js'));
    app.use('/transferencia_contas', require('./routes/financeiro/transferencia_contas.js'));
    app.use('/transferir_plano', require('./routes/financeiro/transferir_plano.js'));
    app.use('/lancamento_conta', require('./routes/financeiro/lancamento_conta.js'));
    app.use('/antecipacao_cartao', require('./routes/financeiro/antecipacao_cartao.js'));
    app.use('/emprestimo', require('./routes/financeiro/emprestimo.js'));

    //parâmetro
    app.use('/empresa', require('./routes/parametro/empresa'));
    app.use('/integracoes', require('./routes/parametro/integracoes'));
    app.use('/projuris', require('./routes/parametro/projuris'));
    app.use('/balanca_carga', require('./routes/parametro/balanca_carga'));
    app.use('/datafrete', require('./routes/parametro/datafrete'));
    app.use('/nextop', require('./routes/parametro/nextop'));
    app.use('/xkey_pagamentos', require('./routes/parametro/xkey_pagamentos'));
    app.use('/bbpay', require('./routes/parametro/bbpay'));
    app.use('/pendencias_integracao', require('./routes/geral/pendencias_integracao'));
    app.use('/espaco_usado', require('./routes/parametro/espaco_usado'));
    app.use('/campos', require('./routes/parametro/parametro_web_campos'));
    app.use('/atividade', require('./routes/parametro/atividade'));
    app.use('/novidade', require('./routes/parametro/novidade'));
    app.use('/eventos_impressao', require('./routes/parametro/eventos_impressao'));
    app.use('/assistentes', require('./routes/parametro/assistentes'));
    app.use('/ibpt', require('./routes/parametro/ibpt'));
    app.use('/eventos_custos', require('./routes/parametro/eventos_custos'));
    app.use('/empresas_grupos', require('./routes/parametro/empresas_grupos'));
    app.use('/textos_empresa', require('./routes/parametro/textos_empresa'));
    app.use('/indice_produtos', require('./routes/parametro/indice_produtos'));
    app.use('/notificacao_tarefa', require('./routes/parametro/notificacao_tarefa'));
    app.use('/usuarios_logados', require('./routes/parametro/usuarios_logados'));
    app.use('/tabelas_espelho', require('./routes/parametro/tabelas_espelho'));
    app.use('/empresa_xkey', require('./routes/parametro/empresa_xkey'));

    //compra
    app.use('/departamento', require('./routes/compra/departamento'));
    app.use('/lote_montagem', require('./routes/compra/lote_montagem'));
    app.use('/necessidade_montagem', require('./routes/compra/necessidade_montagem'));
    app.use('/comissao_montagem', require('./routes/compra/comissao_montagem'));
    app.use('/movimentacao_estoque', require('./routes/compra/movimentacao_estoque'));
    app.use('/planilha_estoque', require('./routes/compra/planilha_estoque'));
    app.use('/produtos_setores', require('./routes/compra/produtos_setores'));
    app.use('/comparativo_setores', require('./routes/compra/comparativo_setores'));
    app.use('/estoque_entrega_futura', require('./routes/compra/estoque_entrega_futura'));
    app.use('/necessidade_producao', require('./routes/compra/necessidade_producao'));
    app.use('/extrato_produtos', require('./routes/compra/extrato_produtos'));
    app.use('/movimentacao_produtos', require('./routes/compra/movimentacao_produtos'));
    app.use('/movimentacao_intervalos', require('./routes/compra/movimentacao_intervalos'));
    app.use('/relatorio_produtos', require('./routes/compra/relatorio_produtos'));
    app.use('/lotes_series', require('./routes/compra/lotes_series'));
    app.use('/corretor_lotes', require('./routes/compra/corretor_lotes'));
    app.use('/acerto_estoque', require('./routes/compra/acerto_estoque'));
    app.use('/acerto_mpt', require('./routes/compra/acerto_mpt'));
    app.use('/balanco', require('./routes/compra/balanco'));
    app.use('/corretor_estoque', require('./routes/compra/corretor_estoque'));
    app.use('/transferencia_setores', require('./routes/compra/transferencia_setores'));
    app.use('/requisicoes', require('./routes/compra/requisicoes'));
    app.use('/relatorio_transferencias', require('./routes/compra/relatorio_transferencias'));
    app.use('/evolucao_estoque', require('./routes/compra/evolucao_estoque'));
    app.use('/analise_pedidos_compra', require('./routes/compra/analise_pedidos_compra'));
    app.use('/setor', require('./routes/compra/setor'));
    app.use('/unidade_medida', require('./routes/compra/unidade_medida'));
    app.use('/nivel', require('./routes/compra/nivel'));
    app.use('/margem_adicional', require('./routes/compra/margem_adicional'));
    app.use('/preco/desbloqueio', require('./routes/compra/desbloqueio_produtos'));
    app.use('/preco/reajuste', require('./routes/compra/reajuste_precos'));
    app.use('/fornecedor', require('./routes/compra/fornecedor'));
    app.use('/orcamentos_compra', require('./routes/compra/orcamentos_compra'));
    app.use('/conferencia_recebimento', require('./routes/compra/conferencia_recebimento'));
    app.use('/avaliacao_fornecedor', require('./routes/compra/avaliacao_fornecedor'));
    app.use('/avaliacao_fornecedor_parametros', require('./routes/compra/avaliacao_fornecedor_parametros'));
    app.use('/fornecedor_homologacao', require('./routes/compra/fornecedor_homologacao'));
    app.use('/fornecedor_ocorrencia', require('./routes/compra/fornecedor_ocorrencia'));
    app.use('/cotacoes_compra', require('./routes/compra/cotacoes_compra'));
    app.use('/solicitacoes_compra', require('./routes/compra/solicitacoes_compra'));
    app.use('/necessidade_compra', require('./routes/compra/necessidade_compra'));
    // Página do fornecedor na cotação (sem login; só o front, com x-chave-front)
    app.use('/cotacao_publica', require('./routes/compra/cotacao_publica'));
    // Portal do cliente do projeto (sem login; só o front, com x-chave-front)
    app.use('/projeto_portal_publico', require('./routes/geral/projeto_portal_publico'));
    // Link online do orçamento/pedido para o cliente (sem login; só o front, com x-chave-front)
    app.use('/orcamento_publico', require('./routes/vendas/orcamento_publico'));
    // Página do link de agendamento da Agenda (sem login; só o front, com x-chave-front)
    app.use('/agenda_publico', require('./routes/vendas/agenda_publico'));
    // Retorno do OAuth do Google Agenda (público: conferido pelo state assinado; controllers/vendas/agenda_google.js)
    app.use('/google_agenda', require('./routes/vendas/google_agenda'));
    app.use('/produto', require('./routes/compra/produto'));
    app.use('/padronizado', require('./routes/compra/padronizado'));
    app.use('/padronizado_cadastro', require('./routes/vendas/padronizado_cadastro'));
    app.use('/regra_comissao', require('./routes/vendas/regra_comissao'));
    app.use('/comissao_gerenciador', require('./routes/vendas/comissao_gerenciador'));
    app.use('/comissao_gerador', require('./routes/vendas/comissao_gerador'));
    // Relatórios gerenciais > Comissões (TForm_RelComis do desktop)
    app.use('/relatorio_comissoes', require('./routes/vendas/relatorio_comissoes'));
    // Vendas > Relatórios gerenciais > Produtos pendentes (025)
    app.use('/produtos_pendentes', require('./routes/vendas/produtos_pendentes'));
    app.use('/produtos_sem_movimento', require('./routes/vendas/produtos_sem_movimento'));
    app.use('/regra_desconto', require('./routes/vendas/regra_desconto'));
    app.use('/excecao_bloqueio', require('./routes/vendas/excecao_bloqueio'));
    app.use('/bloqueio_venda', require('./routes/vendas/bloqueio_venda'));
    app.use('/meta_venda', require('./routes/vendas/meta_venda'));
    app.use('/caracteristica_cadastro', require('./routes/vendas/caracteristica_cadastro'));
    app.use('/classificacao_produto', require('./routes/vendas/classificacao_produto'));
    app.use('/localidade', require('./routes/vendas/localidade'));
    app.use('/tipo_os_cadastro', require('./routes/vendas/tipo_os_cadastro'));
    app.use('/etiqueta_produto', require('./routes/vendas/etiqueta_produto'));
    // Etiquetas do configurador (modelos em mm, PDF de pedidos, faturamentos e caixas da separação): docs/etiquetas/02_fase1_api.md
    app.use('/etiquetas', require('./routes/geral/etiquetas'));
    // Mala direta de clientes (Utilitários > Etiquetas > 086 - Clientes): listagem; o PDF sai por /etiquetas/gerar (origem CLIENTE)
    app.use('/mala_direta/clientes', require('./routes/mala_direta/clientes'));
    app.use('/mala_direta/produtos', require('./routes/mala_direta/produtos'));
    app.use('/mala_direta/faturamentos', require('./routes/mala_direta/faturamentos'));
    app.use('/mala_direta/grades', require('./routes/mala_direta/grades'));
    app.use('/mala_direta/veiculos', require('./routes/mala_direta/veiculos'));
    app.use('/mala_direta/pedidos', require('./routes/mala_direta/pedidos'));
    app.use('/mala_direta/series_lotes', require('./routes/mala_direta/series_lotes'));
    app.use('/modelo_produto', require('./routes/vendas/modelo_produto'));
    app.use('/produto_alteracao', require('./routes/vendas/produto_alteracao'));
    app.use('/servico', require('./routes/compra/servico'));
    app.use('/servico_cadastro', require('./routes/vendas/servico_cadastro'));
    app.use('/grupo_servico', require('./routes/compra/grupo_servico'));
    app.use('/tipo_administracao', require('./routes/imobiliaria/tipo_administracao'));
    app.use('/ramo', require('./routes/imobiliaria/ramo'));
    // Editora > Cadastro > Especialidades
    app.use('/especialidade', require('./routes/editora/especialidade'));
    app.use('/tabela_irpf', require('./routes/imobiliaria/tabela_irpf'));
    app.use('/tabela_reducao', require('./routes/imobiliaria/tabela_reducao'));
    app.use('/imovel', require('./routes/imobiliaria/imovel'));
    app.use('/contrato_adm', require('./routes/imobiliaria/contrato_adm'));
    app.use('/locacao', require('./routes/imobiliaria/locacao'));
    // Shopping > Locações, Extras, Ordens de faturamento, Chamada de capital e Histórico de boxes
    app.use('/shp_locacao', require('./routes/imobiliaria/shp_locacao'));
    app.use('/shp_extra', require('./routes/imobiliaria/shp_extra'));
    app.use('/shp_ordem_fatur', require('./routes/imobiliaria/shp_ordem_fatur'));
    app.use('/shp_chamada_capital', require('./routes/imobiliaria/shp_chamada_capital'));
    app.use('/box_historico', require('./routes/imobiliaria/box_historico'));
    app.use('/contrato_adm_extra', require('./routes/imobiliaria/contrato_adm_extra'));
    app.use('/locacao_extra', require('./routes/imobiliaria/locacao_extra'));
    app.use('/locacao_historico', require('./routes/imobiliaria/locacao_historico'));
    app.use('/locacao_faturloja', require('./routes/imobiliaria/locacao_faturloja'));
    app.use('/ordem_locacao', require('./routes/imobiliaria/ordem_locacao'));
    app.use('/ordem_repasse', require('./routes/imobiliaria/ordem_repasse'));
    app.use('/recibo_proprietario', require('./routes/imobiliaria/recibo_proprietario'));
    app.use('/repasse_personalizado', require('./routes/imobiliaria/repasse_personalizado'));
    app.use('/recebimento_imovel', require('./routes/imobiliaria/recebimento_imovel'));
    app.use('/movimento_aluguel', require('./routes/imobiliaria/movimento_aluguel'));
    app.use('/imposto_renda', require('./routes/imobiliaria/imposto_renda'));
    app.use('/informe_rendimentos', require('./routes/imobiliaria/informe_rendimentos'));
    // Contábil e Escrita
    app.use('/competencia', require('./routes/contabil/competencia'));
    app.use('/contabil_area_contador', require('./routes/contabil/area_contador'));
    // Contábil e Escrita > Painel do escritório: os clientes de um contador, sem o JWT de empresa (services/contabil/painel_escritorio)
    app.use('/contador_painel', require('./routes/contabil/painel_escritorio'));
    app.use('/contabil_conferencia_mes', require('./routes/contabil/conferencia_mes'));
    app.use('/contabil_fechamento_fiscal', require('./routes/contabil/fechamento_fiscal'));
    app.use('/pacote_xml', require('./routes/fiscal/pacote_xml'));
    app.use('/contabil_lote', require('./routes/contabil/lote'));
    app.use('/contabil_lancamento', require('./routes/contabil/lancamento'));
    app.use('/contabil_cordilheira', require('./routes/contabil/cordilheira'));
    app.use('/contabil_historico', require('./routes/contabil/historico'));
    app.use('/contabil_razao', require('./routes/contabil/razao'));
    app.use('/contabil_balancete', require('./routes/contabil/balancete'));
    app.use('/contabil_balanco', require('./routes/contabil/balanco'));
    app.use('/contabil_dre', require('./routes/contabil/dre'));
    app.use('/contabil_resumo_balancete', require('./routes/contabil/resumo_balancete'));
    app.use('/contabil_demonstrativo_anual', require('./routes/contabil/demonstrativo_anual'));
    app.use('/contabil_taxa_inadimplencia', require('./routes/contabil/taxa_inadimplencia'));
    app.use('/contabil_condominio_publicidade', require('./routes/contabil/condominio_publicidade'));
    app.use('/contabil_previsto_realizado', require('./routes/contabil/previsto_realizado'));
    app.use('/contabil_publicidade', require('./routes/contabil/publicidade'));
    app.use('/contabil_diario', require('./routes/contabil/diario'));
    app.use('/contabil_inventario', require('./routes/contabil/inventario'));
    app.use('/contabil_correcao_inventario', require('./routes/contabil/correcao_inventario'));
    app.use('/contabil_ciap', require('./routes/contabil/ciap'));
    app.use('/contabil_estoque_sped', require('./routes/contabil/estoque_sped'));
    app.use('/contabil_icms_rs', require('./routes/contabil/icms_rs'));
    app.use('/contabil_ressarcimento_st', require('./routes/contabil/ressarcimento_st'));
    app.use('/contabil_espelho_fiscal', require('./routes/contabil/espelho_fiscal'));
    app.use('/contabil_sped_fiscal', require('./routes/contabil/sped_fiscal'));
    app.use('/contabil_sped_contribuicoes', require('./routes/contabil/sped_contribuicoes'));
    app.use('/contador_guia', require('./routes/contabil/contador_guia'));
    app.use('/contador_pendencia', require('./routes/contabil/contador_pendencia'));
    app.use('/contador_documento', require('./routes/contabil/contador_documento'));
    app.use('/contabil_sped_estoque_abertura', require('./routes/contabil/sped_estoque_abertura'));
    app.use('/contabil_sped_creditos', require('./routes/contabil/sped_creditos'));
    app.use('/contabil_sped_beneficio', require('./routes/contabil/sped_beneficio'));
    app.use('/contabil_posicao_inventario', require('./routes/contabil/posicao_inventario'));
    app.use('/contabil_movimento_inventario', require('./routes/contabil/movimento_inventario'));
    app.use('/contabil_apuracao_icms', require('./routes/contabil/apuracao_icms'));
    app.use('/contabil_apuracao_ncm', require('./routes/contabil/apuracao_ncm'));
    app.use('/contabil_apuracao_pis_cofins', require('./routes/contabil/apuracao_pis_cofins'));
    app.use('/contabil_faturamento_detalhado', require('./routes/contabil/faturamento_detalhado'));
    app.use('/contabil_livro_fiscal', require('./routes/contabil/livro_fiscal'));
    app.use('/dimob', require('./routes/imobiliaria/dimob'));
    app.use('/parametros_imobiliaria', require('./routes/imobiliaria/parametros_imobiliaria'));
    app.use('/dimob_arquivo', require('./routes/imobiliaria/dimob_arquivo'));
    app.use('/reajuste_aluguel', require('./routes/imobiliaria/reajuste_aluguel'));
    app.use('/tab_precos', require('./routes/financeiro/tabela_preco'));
    app.use('/tabela_preco_cadastro', require('./routes/compra/tabela_preco_cadastro'));
    app.use('/tab_preco_cliente', require('./routes/compra/tabela_preco_cliente'));
    // app.use('/transportadora_mercos', require('./routes/compra/transportadora_mercos'));
    // app.use('/fornecedor_marketplaces_ids', require('./routes/compra/fornecedor_marketplaces_ids'));

    //vendas
    app.use('/colaborador', require('./routes/vendas/colaborador'));
    app.use('/permissoes', require('./routes/vendas/permissoes'));
    app.use('/permissoes_modulo', require('./routes/vendas/permissoes_modulo'));
    app.use('/permissoes_funcoes', require('./routes/vendas/permissoes_funcoes'));
    app.use('/permissoes_arvore', require('./routes/vendas/permissoes_arvore'));
    app.use('/pedido', require('./routes/vendas/pedido'));
    // Fiscal: cálculo de impostos (services/fiscal/tributacao; o /pedido/imposto usa o mesmo serviço)
    app.use('/fiscal/impostos', require('./routes/fiscal/impostos'));
    // Vendas > Documentos fiscais recebidos (MD-e e Distribuição DF-e de NF-e e CT-e; services/fiscal/dfe)
    app.use('/dfe', require('./routes/fiscal/dfe'));
    // Guia GNRE do faturamento (/faturamentos/:id/gnre) e parâmetros da GNRE por empresa (services/fiscal/gnre)
    app.use('/faturamentos', require('./routes/fiscal/gnre_faturamento'));
    app.use('/gnre', require('./routes/fiscal/gnre'));
    // Etiqueta dos Correios do faturamento (/faturamentos/:id/correios) e PDF do lote (services/logistica/correios)
    app.use('/faturamentos', require('./routes/logistica/correios_faturamento'));
    app.use('/correios', require('./routes/logistica/correios'));
    // Contábil e Escrita > Créditos de CBS/IBS (services/fiscal/credito_ibscbs)
    app.use('/credito_ibscbs', require('./routes/fiscal/credito_ibscbs'));
    // Contábil e Escrita > Débitos de CBS (services/fiscal/debito_cbs)
    app.use('/debito_cbs', require('./routes/fiscal/debito_cbs'));
    // DARF da CBS: saldo do período e notas do fornecedor (services/fiscal/darf_cbs)
    app.use('/darf_cbs', require('./routes/fiscal/darf_cbs'));
    // Contábil e Escrita > Pagamentos de CBS (services/fiscal/pagamento_cbs)
    app.use('/pagamento_cbs', require('./routes/fiscal/pagamento_cbs'));
    // Contábil e Escrita > Painel da CBS (services/fiscal/painel_cbs)
    app.use('/painel_cbs', require('./routes/fiscal/painel_cbs'));
    // Monitor interno da CBS para a equipe da Xkey (tela do Acesso restrito; services/fiscal/monitor_cbs)
    app.use('/monitor_cbs', require('./routes/fiscal/monitor_cbs'));
    // Fiscal > Integração SysNF: NFS-e, NFC-e e NF-e (services/fiscal/sysnf)
    app.use('/sysnf', require('./routes/fiscal/sysnf'));
    app.use('/pedidos_venda', require('./routes/vendas/pedidos_venda'));
    app.use('/controle_pedidos', require('./routes/vendas/controle_pedidos'));
    app.use('/painel_vendas', require('./routes/vendas/painel_vendas'));
    app.use('/lucratividade_vendas', require('./routes/vendas/lucratividade_vendas'));
    app.use('/resumo_faturamentos', require('./routes/vendas/resumo_faturamentos'));
    app.use('/vendas_custos_lucros', require('./routes/vendas/vendas_custos_lucros'));
    app.use('/clientes_vendas', require('./routes/vendas/clientes_vendas'));
    // CRM > Reativação de clientes (regra de compra única em utils/compras_cliente.js)
    app.use('/clientes_reativacao', require('./routes/vendas/clientes_reativacao'));
    app.use('/analise_servicos', require('./routes/vendas/analise_servicos'));
    app.use('/produtos_vendas', require('./routes/vendas/produtos_vendas'));
    app.use('/grades_vendas', require('./routes/vendas/grades_vendas'));
    app.use('/regioes_vendas', require('./routes/vendas/regioes_vendas'));
    app.use('/cross_sell_vendas', require('./routes/vendas/cross_sell_vendas'));
    app.use('/filtro_salvo', require('./routes/geral/filtro_salvo'));
    app.use('/relatorios_personalizados', require('./routes/geral/relatorio_personalizado'));
    app.use('/grid_preferencia', require('./routes/geral/grid_preferencia'));
    app.use('/preferencias_usuario', require('./routes/geral/preferencias_usuario'));
    app.use('/tipo_pedido', require('./routes/vendas/tipo_pedido'));
    app.use('/serie', require('./routes/vendas/serie'));
    app.use('/seguradora', require('./routes/vendas/seguradora'));
    app.use('/composicao_despesa', require('./routes/vendas/composicao_despesa'));
    app.use('/mdfe', require('./routes/vendas/mdfe'));
    app.use('/expedicao', require('./routes/vendas/expedicao'));
    // Venda e Faturamento > Faturamento > Expedição (TForm_Expedicoes do desktop; /expedicao acima é a das entregas do responsável)
    app.use('/expedicoes', require('./routes/vendas/expedicoes'));
    app.use('/tab_preco_vendedor', require('./routes/vendas/tabela_preco_vendedor'));
    app.use('/status', require('./routes/vendas/status'));
    // CRM > Cadastros do CRM: Mídias (197), Campanhas (196) e Eventos (195)
    app.use('/crm_midia', require('./routes/crm/cadastros')('midia'));
    app.use('/crm_campanha', require('./routes/crm/cadastros')('campanha'));
    app.use('/crm_evento', require('./routes/crm/cadastros')('evento'));
    // CRM > Cadastros > Estratégias (194) e Configurações > Status de oportunidades (1049)
    app.use('/crm_estrategia', require('./routes/crm/estrategia'));
    app.use('/crm_status_oportunidade', require('./routes/crm/status_oportunidade'));
    // CRM: concorrentes (193) e oportunidades (190, com os concorrentes da oportunidade)
    app.use('/crm_concorrente', require('./routes/crm/concorrente'));
    app.use('/crm_oportunidade', require('./routes/crm/oportunidade'));
    app.use('/crm_lead', require('./routes/crm/lead'));
    // CRM > Histórico de leads (443)
    app.use('/crm_lead_historico', require('./routes/crm/lead_historico'));
    // CRM > Painel do CRM (tela inicial do módulo CRM)
    app.use('/crm_painel', require('./routes/crm/painel'));
    // BI > Planejamento estratégico: painel (1078) e Metas e indicadores (1080)
    app.use('/bi/planejamento', require('./routes/bi/planejamento'));
    app.use('/nfe', require('./routes/vendas/nfe'));
    app.use('/microrregiao', require('./routes/vendas/vend_microrregiao'));
    app.use('/parametros', require('./routes/parametro/parametros'));
    app.use('/parametros_sistema', require('./routes/parametro/parametros_sistema'));
    app.use('/parametros_clientes', require('./routes/parametro/parametros_sistema'));
    app.use('/tipo_os', require('./routes/vendas/tipo_os'));
    app.use('/prod_clie', require('./routes/vendas/prod_clie'));
    app.use('/prod_notas', require('./routes/vendas/prod_notas'));
    app.use('/expedicao_hist', require('./routes/vendas/expedicao_hist'));
    app.use('/expedicao_separacao', require('./routes/vendas/expedicao_separacao'));
    app.use('/movimento_pro_orca', require('./routes/vendas/movimento_pro_orca'));
    app.use('/fotos_separacao', require('./routes/vendas/fotos_separacao'));
    app.use('/metas', require('./routes/vendas/metas'));
    app.use('/empresa_parametros', require('./routes/parametro/empresa_parametros'));
    app.use('/whatsapp', require('./routes/integracao/whatsapp'));
    app.use('/xkeychat', require('./routes/integracao/xkeychat'));
    app.use('/integracao/demander', require('./routes/integracao/demander'));
    app.use('/sax/demander', require('./routes/integracao/demander_desktop'));
    app.use('/integracao/magento2', require('./routes/integracao/magento2'));
    app.use('/integracao/lojaintegrada', require('./routes/integracao/lojaintegrada'));
    app.use('/integracao/sisecommerce', require('./routes/integracao/sisecommerce'));
    app.use('/integracao/tray', require('./routes/integracao/tray'));
    app.use('/integracao/wapstore', require('./routes/integracao/wapstore'));
    app.use('/integracao/commerceplus', require('./routes/integracao/commerceplus'));
    app.use('/integracao/distribuidor', require('./routes/integracao/distribuidor'));
    app.use('/integracao/anymarket', require('./routes/integracao/anymarket'));
    app.use('/integracao/plug4market', require('./routes/integracao/plug4market'));
    app.use('/caixa_carrinho', require('./routes/vendas/caixa_carrinho'));
    app.use('/caixa_padrao', require('./routes/vendas/caixa_padrao'));
    app.use('/separacao_ocorrencia', require('./routes/vendas/separacao_ocorrencia'));
    app.use('/ocorrencias_entrega', require('./routes/vendas/ocorrencia_entrega'));
    app.use('/conemb', require('./routes/compras/conemb'));
    app.use('/cruzamento_frete', require('./routes/compras/cruzamento_frete'));
    app.use('/doccob', require('./routes/compras/doccob'));
    app.use('/notfis', require('./routes/compras/notfis'));
    app.use('/pedidos_produto', require('./routes/vendas/pedidos_produto'));
    app.use('/produtos_locados', require('./routes/vendas/produtos_locados'));
    app.use('/conferencia', require('./routes/vendas/conferencia'));
    app.use('/pdv', require('./routes/vendas/pdv'));

    // PPCP
    app.use('/operacoes', require('./routes/ppcp/operacoes.js'));
    app.use('/itemoperacao', require('./routes/ppcp/itemoperacao.js'));
    app.use('/ordens_producao', require('./routes/ppcp/ordens_producao.js'));
    app.use('/previsao_carregamento', require('./routes/ppcp/previsao_carregamento.js'));
    app.use('/retrabalho_classificacao', require('./routes/ppcp/retrabalho_classificacao.js'));
    app.use('/retrabalho', require('./routes/ppcp/retrabalho.js'));
    app.use('/motivo_perda', require('./routes/ppcp/motivo_perda.js'));
    // PPCP > Cadastros auxiliares (controllers/ppcp/cadastros)
    // Impressora da célula do usuário (antes de /celula_trabalho/:id)
    app.use('/celula_trabalho/impressora', require('./routes/ppcp/celula_impressora.js'));
    // Agente de impressão de etiquetas (fila da impressora tipo API): só token da aplicação, sem JWT
    app.use('/impressao/etiquetas', require('./routes/ppcp/fila_etiquetas.js'));
    // Impressão das requisições de transferência entre setores (imprimir_requisicao.exe): só token da aplicação, sem JWT
    app.use('/impressao/requisicoes', require('./routes/compra/requisicao_impressao.js'));
    app.use('/celula_trabalho', require('./routes/ppcp/cadastro_auxiliar.js')('celulas'));
    app.use('/maquina', require('./routes/ppcp/cadastro_auxiliar.js')('maquinas'));
    app.use('/recurso', require('./routes/ppcp/cadastro_auxiliar.js')('recursos'));
    app.use('/ferramenta', require('./routes/ppcp/cadastro_auxiliar.js')('ferramentas'));
    app.use('/conjunto', require('./routes/ppcp/cadastro_auxiliar.js')('conjuntos'));
    app.use('/operador', require('./routes/ppcp/cadastro_auxiliar.js')('operadores'));
    app.use('/horario_trabalho', require('./routes/ppcp/cadastro_auxiliar.js')('horarios'));
    app.use('/movinterno', require('./routes/ppcp/movinterno.js'));
    app.use('/apontamento', require('./routes/ppcp/apontamento.js'));
    app.use('/analise_ppcp', require('./routes/ppcp/analise_ppcp.js'));
    app.use('/analise_ordens_producao', require('./routes/ppcp/analise_ordens_producao.js'));

    // Pedagogia > Cursos, Disciplinas, Salas de Aula e Turmas (controllers/pedagogia/cadastros)
    app.use('/pedagogia', require('./routes/pedagogia/painel.js'));
    app.use('/curso', require('./routes/pedagogia/curso.js'));
    app.use('/pacote', require('./routes/pedagogia/pacote.js'));
    app.use('/pacote_sub', require('./routes/pedagogia/pacote_sub.js'));
    app.use('/disciplina', require('./routes/pedagogia/disciplina.js'));
    app.use('/sala', require('./routes/pedagogia/sala.js'));
    app.use('/turma', require('./routes/pedagogia/turma.js'));
    app.use('/pauta', require('./routes/pedagogia/pauta.js'));
    app.use('/reposicao', require('./routes/pedagogia/reposicao.js'));
    app.use('/presenca', require('./routes/pedagogia/presenca.js'));
    app.use('/avaliacao', require('./routes/pedagogia/avaliacao.js'));
    app.use('/turma_transferencia', require('./routes/pedagogia/transferencia.js'));
    app.use('/extra_classe', require('./routes/pedagogia/extra_classe.js'));
    app.use('/extra_classe_matricula', require('./routes/pedagogia/extra_classe_matricula.js'));

    // enderecamento
    app.use('/enderecamento', require('./routes/enderecamento/enderecamento'));
    app.use('/enderecamento_area', require('./routes/enderecamento/enderecamento_area'));
    app.use('/enderecamento_setor', require('./routes/enderecamento/enderecamento_setor'));
    app.use('/vinculo_prod_enderecamento', require('./routes/enderecamento/vinculo_prod_enderecamento'));
    app.use('/vinculo_prod_ender_requisicao', require('./routes/enderecamento/vinculo_prod_ender_requisicao'));

    // Integração
    app.use('/webcontinental', require('./routes/integracao/webcontinental'));
    app.use('/chavenco', require('./routes/integracao/chavenco'));

    // upload de fotos
    app.use('/uploadsFotos', require('./routes/upload/uploadFotos'));
    app.use('/searchFotos', require('./routes/upload/searchFotos'));

    //zxing
    app.use('/lerCodigoBarras', require('./routes/zxing/lerCodigoBarras'));

    // Módulos contratados à parte, instalados ao lado da API (MODULOS_DIR, padrão ../saxweb-modulos; ver utils/modulos_instalados.js):
    // licença e parâmetros da empresa de cada um em /modulos e as rotas que cada módulo registra, sempre com a licença conferida
    app.use('/modulos', require('./routes/geral/modulos'));
    require('./utils/modulos_instalados').montarRotas(app);

    return app
}