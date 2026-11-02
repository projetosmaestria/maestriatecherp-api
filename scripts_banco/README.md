# Scripts de banco de dados

Mudanças de estrutura e de catálogo que o SAX Web precisa nos bancos do cliente (`${DB_PREFIX}_principal`,
`_publico`, `_financeiro`, `_producao`, `_xlog`). Cada script é parametrizado com `${DB_PREFIX}`: troque pelo
prefixo do cliente antes de rodar (ex.: `sed "s/\${DB_PREFIX}/engepad/g" script.sql | mysql --default-character-set=utf8`).

Regras (ver também a seção "Revisão do banco de dados" do CLAUDE.md do front):

- todo script novo fica nesta pasta e entra na tabela abaixo, na mesma entrega;
- faça backup das tabelas alteradas antes de aplicar e avise o impacto no SAX desktop;
- não crie chave estrangeira em campo que o desktop grava com `0` para "sem vínculo";
- rode com o cliente em UTF-8 para os comentários e textos manterem os acentos.

## Ordem de aplicação

Os scripts são independentes entre si, exceto:

1. `script_motoristas_caixas_permissoes.sql` antes de qualquer script de permissões da faixa 1000+ (ele amplia
   `permissoes_funcoes.ITEM_CODIGO` para 4 caracteres): `script_produtos_auxiliares_permissoes.sql`,
   `script_status_dre_permissoes.sql`, `script_ppcp_permissoes.sql` e `script_integracao_empresa.sql`.
2. `script_log_alteracao.sql` antes de usar telas com histórico/auditoria.
3. `script_separacao_caixa_parametros.sql` antes de `script_faturamento_app_whatsapp.sql` (este acrescenta colunas
   em `empresa_parametros`, criada por aquele).
4. `script_log_estoque.sql` antes de subir a API com a rotina única de estoque (`services/estoque/movimento.js`): sem a
   tabela `log_estoque`, toda gravação de estoque (nota, exclusão de nota, lote de montagem, PPCP, retalho) falha e
   nada é gravado.

## Scripts

"Aplicado" registra onde o script já rodou até a data indicada (engepad = base local de testes; demo = bancos
`demo_*`, recriados a partir da engepad; eletran2015 = base de referência do cliente, aplicada pelo usuário).
Atualize a coluna ao aplicar em um cliente.

| Script | Data | O que faz | Tipo | Impacto no desktop | Aplicado (31/10/2026) |
|---|---|---|---|---|---|
| script_separacao_caixa_parametros.sql | 06/10/2026 | Parâmetros da empresa do SAX Web/aplicativo, cadastro de caixas/carrinhos e separação no aplicativo | Estrutura (tabelas novas + colunas em `movimento_pro_orca`) | Nenhum (tabelas só do SAX Web) | engepad e demo, exceto a seção 4 (colunas `CAIXA_ID`, `DATA_INICIO_SEPARACAO`, `DATA_FIM_SEPARACAO`, `ORIGEM` e `SITUACAO` de `movimento_pro_orca`), que faltava nas duas em 01/11/2026 (sem ela a Separação pendente responde 500): no demo entra pelo `demo/criar_bancos.sh`; na engepad aplicada em 01/11/2026, com backup em `bkp_movimento_pro_orca_20261101` |
| script_log_alteracao.sql | 27/10/2026 | Tabela `log_alteracao` (xlog) da auditoria campo a campo | Estrutura (tabela nova) | Nenhum | engepad, demo |
| script_modelos_veiculos.sql | 27/10/2026 | Índice da marca em `cad_mode` | Índice | Nenhum | engepad, demo |
| script_motoristas_caixas_permissoes.sql | 27/10/2026 | Permissões 1000 e 1001, `ITEM_CODIGO` com 4 caracteres, motoristas e vínculo motorista × veículo | Catálogo + estrutura | `ITEM_CODIGO` maior; catálogo não é recarregado pelo desktop | engepad, demo |
| script_redes_subregioes.sql | 27/10/2026 | Cidades das sub-regiões (`subregiao_cidades`), remove repetidas e órfãs | Estrutura + limpeza | Nenhum | engepad, demo |
| script_tipos_pedido_grupos_usuario.sql | 27/10/2026 | Integridade de tipos de pedido e grupos de usuários; remove permissões de grupos inexistentes | Chaves + limpeza | Exclusão de grupo passa a levar as permissões | engepad, demo |
| script_vinculos_fornecedor.sql | 27/10/2026 | Chaves das tabelas de vínculo do fornecedor; remove órfãos e repetidos | Chaves + limpeza | Exclusão do fornecedor leva os vínculos | engepad, demo |
| script_contas_movimento_open_finance.sql | 28/10/2026 | Colunas do Open Finance em `ct_mvto` | Estrutura (colunas) | Nenhum (colunas com padrão) | engepad, demo |
| script_dre_tabelas.sql | 28/10/2026 | Tabelas do DRE gerencial (modelos, blocos, variáveis) | Estrutura (tabelas novas) | Nenhum | engepad, demo |
| script_faturamento_app_whatsapp.sql | 28/10/2026 | Aprovação de pagamento, fotos do faturamento e confirmação pelo WhatsApp | Estrutura | Nenhum (colunas com padrão) | engepad, demo |
| script_formas_pagamento.sql | 28/10/2026 | Índices das taxas por tipo de recebimento (`tiporec_fpgto`) | Índice | Nenhum | engepad, demo |
| script_produtos_auxiliares_permissoes.sql | 28/10/2026 | Permissões 1002 (Categorias) e 1003 (Unidades de medida) | Catálogo | Nenhum | engepad, demo |
| script_produtos_grades_permissoes.sql | 28/10/2026 | Liga os itens de Grades e Referências ao submenu certo em Configurar Permissões | Catálogo | Árvore de permissões corrigida | engepad, demo |
| script_status_dre_permissoes.sql | 28/10/2026 | Permissões 1004 (Status), 1005 e 1006 (DRE) | Catálogo | Nenhum | engepad, demo |
| script_filtro_salvo.sql | 29/10/2026 | Tabela `filtro_salvo` dos filtros avançados salvos | Estrutura (tabela nova) | Nenhum | engepad, demo |
| script_integracao_conciliadora_unica.sql | 30/10/2026 | Uma configuração da Conciliadora por empresa (chave única) | Chave + limpeza | Nenhum | engepad, demo, eletran2015 |
| script_cliente_vinculos_unicos.sql | 31/10/2026 | Chave única em tipos de recebimento e formas de pagamento do cliente; remove repetidos | Chave + limpeza | Repetição passa a ser recusada pelo banco | engepad, demo |
| script_notificacoes.sql | 31/10/2026 | Amplia `avisoslog` (xlog) para as notificações do SAX Web | Estrutura (colunas) | Nenhum (bandeja continua lendo) | engepad, demo |
| script_ppcp_permissoes.sql | 31/10/2026 | Permissões 1007 a 1010 do PPCP (roteiros, motivos de perda, operadores, lotes) | Catálogo | Nenhum | engepad, demo |
| script_ppcp_indices.sql | 31/10/2026 | Índices em `ajuste_empenho`, `ped_prod`, `itemoperacao` e `producoes` | Índice | Nenhum (consultas mais rápidas) | engepad, demo |
| script_ppcp_cadastros_ativo_indices.sql | 31/10/2026 | Coluna `ATIVO` (S/N, padrão S) em `celulas_trab`, `maquinas`, `recursos`, `ferramentas`, `conjunto` e `motivo_perda` e índices de vínculo (`maquinas_ferramentas`, `maquinas_conjunto`, `itemoperacao`, `apon_perda`, `recursos`); reexecutável | Estrutura (coluna) + índice | Nenhum na gravação (INSERTs do desktop nomeiam as colunas; padrão S). O desktop não lê `ATIVO`: cadastros inativados no SAX Web continuam aparecendo no desktop | engepad, demo (backup `bkp_<tabela>_20261031`) |
| script_roteiro_ferramenta_conjunto.sql | 31/10/2026 | Coluna `FERRAMENTA_TIPO` (F ferramenta / C conjunto) em `itemoperacao` e `operacao_producao`: etapa com conjunto | Estrutura (colunas) | Nenhum (padrão F, o que o desktop já mostra) | engepad, demo (backup `bkp_<tabela>_20261031`) |
| script_log_estoque.sql | 31/10/2026 | Tabela `log_estoque` (xlog): log próprio de cada movimento de estoque gravado/estornado pela API (usuário, origem WEB/APP/API, documento, produto, setor, quantidade convertida, saldo antes/depois, código do movimento); obrigatória para a rotina única de estoque; reexecutável | Estrutura (tabela nova) | Nenhum (tabela só do SAX Web) | engepad, demo |
| script_parametro_web_campos.sql | 31/10/2026 | Índice único (empresa + módulo + campo) e índice da empresa em `parametro_web_campos`; a API deixou de criar linhas padrão na leitura (cria só ao gravar). Conferir repetidos antes (o script não apaga) | Índice | Nenhum (tabela só do SAX Web) | engepad, demo |
| script_colaboradores.sql | 31/10/2026 | Permissão 1011 (Dados de RH do colaborador: .01 Visualizar, .02 Alterar) ao lado do 003; função 003.08 "Vendedores com pedido aguardando aprovação"; chave única `(LIG_ID_USUARIO, LIG_ID_FILIAL)` em `usuario_filial` (só se não houver repetidos; órfãos ficam); índice em `usuario_configuracao_impressao.USUARIO_ID`; reexecutável | Catálogo + chave + índice | Nenhum (o desktop apaga e regrava a liberação de filial; catálogo não é recarregado) | engepad, demo |
| script_alteracao_dinamica_clientes.sql | 01/11/2026 | Permissão 1012 (Alterações dinâmicas de clientes: .01 Acessar/Efetuar) ao lado do 078 em Clientes; índice em `historico_vendedor_cliente.VENDEDOR_ID`; reexecutável. Rodar depois do `script_motoristas_caixas_permissoes.sql` | Catálogo + índice | Nenhum (catálogo não é recarregado pelo desktop; o índice só acelera consultas) | engepad (backup `bkp_permissoes_item_20261101b` e `bkp_permissoes_funcoes_20261101b`), demo (backup `bkp_permissoes_item_20261101` e `bkp_permissoes_funcoes_20261101`) |
| script_atividades.sql | 01/11/2026 | Coluna `ATIVO` (S/N, padrão S) em `publico.cad_ativ` (Atividades e profissões) e índices de uso em `cad_forn(ATIVIDADE)`, `regras_ativ(CNAE)` e `principal.atividades_regra_ibscbs(CNAE_ID)`; sem chave única (a unicidade de denominação e CNAE fica na API); reexecutável | Estrutura (coluna) + índice | Nenhum na gravação (o INSERT do desktop nomeia CNAE e NOME; padrão S). O desktop não lê `ATIVO`: atividades inativadas no SAX Web continuam aparecendo no desktop | engepad, demo (backup `bkp_cad_ativ_20261101`) |
| script_integracao_empresa.sql | 01/11/2026 | Tabela `integracao_empresa` (principal) da Loja de integrações do SAX Web (integração ativada por empresa; chave única empresa + integração, índice integração + ativo, sem chave estrangeira); carga inicial com `INSERT IGNORE` das integrações com a flag do desktop ligada (só empresas existentes); permissões 1013 (Loja de integrações: .01 Consultar, .02 Ativar/desativar) e 1014 (Parâmetros das integrações: .01 Consultar, .03 Alterar, .06 Testar conexão) ao lado do 315; reexecutável. Rodar depois do `script_motoristas_caixas_permissoes.sql` | Estrutura (tabela nova) + catálogo | Nenhum (tabela só do SAX Web; catálogo não é recarregado pelo desktop) | demo (backup `bkp_permissoes_item_20261101c` e `bkp_permissoes_funcoes_20261101c`); engepad (backup `bkp_permissoes_item_20261101c` e `bkp_permissoes_funcoes_20261101c`; carga: Correios nas empresas 1 e 2) |
| script_margens_niveis.sql | 01/11/2026 | Coluna `ATIVO` (S/N, padrão S) em `publico.comp_margem` (Margens adicionais / Composições da margem) e índices em `tab_precos_niveis(TAB_PRECO)`, `tab_precos_niveis(NIVEL)` e `margem_prod(MARGEM)` (este só se nenhum índice começar por MARGEM; a chave única `INDEX_MARGEMPROD` já começa); reexecutável | Estrutura (coluna) + índice | Nenhum na gravação (INSERT do desktop nomeia as colunas; padrão S). O desktop não lê `ATIVO`: margem inativada no SAX Web continua na consulta do desktop e na soma da margem adicional dos produtos sem margem própria | demo (backup `bkp_<tabela>_20261101`); engepad (backup `bkp_<tabela>_20261101`) |
| script_tabelas_precos.sql | 01/11/2026 | Tabelas de preços do SAX Web: remove de `publico.descmax_prod` as linhas com tabela de preço inexistente (backup em `bkp_descmax_prod_orfaos`; 229 na engepad) e cria os índices da conferência de uso antes de excluir uma tabela: `principal.cad_orca(TABELA_PRECO_ID)`, `pro_orca(Id_TabPreco)` e `mvto_produtos(COD_TABELA)` (este com cerca de 5,5 MB por 370 mil linhas, criado sem travar a tabela); reexecutável | Limpeza + índice | Nenhum (as linhas removidas não pertencem a nenhuma tabela de preços; a gravação de `mvto_produtos` atualiza um índice a mais) | demo (backup `bkp_descmax_prod_20261101`); engepad (229 órfãos guardados em `bkp_descmax_prod_orfaos`, backup completo `bkp_descmax_prod_20261101`) |
| script_precos.sql | 01/11/2026 | Custos e preços, etapa A (serviço único de preços e Desbloqueio de produtos): índice `(PRODUTO, DATA)` em `xlog.log_prod` (só tinha a chave primária; ~187 mil linhas na engepad), índices `(PRODUTO_ID, DATA)`, `(FATURAMENTO_ID)` e `(ORDEM_PRODUCAO_ID)` em `principal.historico_custo_produto` e remoção das linhas de `publico.descmax_prod` de produto inexistente (guardadas em `bkp_descmax_prod_sem_produto`; 231 na engepad); reexecutável | Índice + limpeza | Nenhum (índices só aceleram consultas; as linhas removidas não pertencem a nenhum produto) | demo (backup `bkp_descmax_prod_20261101p` e `bkp_historico_custo_produto_20261101`); engepad (mesmos backups; 231 linhas sem produto guardadas em `bkp_descmax_prod_sem_produto`) |
| script_caixa_balcao_indices.sql | 02/11/2026 | Índices `caixas_mvtos(MVTO_CAIXA, PAGAR_RECEB)`, `caixa_mvto_credito_cliente_nf(MV_CAIXA_ID)` e `cheques(COD_CAIXA)`, usados no cálculo dos saldos do caixa (Resumo e Movimento de caixa/balcão) e no estorno de baixas; reexecutável (só cria o que falta) | Índice | Nenhum (consultas mais rápidas, inclusive as do próprio desktop no resumo/fechamento do caixa) | engepad, demo (backup `bkp_<tabela>_20261102`) |
| script_contas_receber.sql | 02/11/2026 | Contas a receber refeita no SAX Web: índices `ct_receb(DATA_PGTO)`, `ct_receb(AGRUP_ORIGEM)`, `ct_rateio(RECEBER_ID)` e `ct_rateio(PAGAR_ID)`; funções 102.38 (Alterar Projuris) e 102.39 (Ver recebimentos de outros vendedores de todos Departamentos), que o desktop já usa e faltavam no catálogo, e texto da 102.14 igual ao do desktop ("... mesmo Departamento"); reexecutável | Índice + catálogo | Nenhum na gravação (índices só aceleram consultas; catálogo não é recarregado pelo desktop). Em bases grandes o `ALTER` trava `ct_receb` enquanto cria o índice: rodar fora do horário | engepad, demo (backup `bkp_ct_receb_20261102`, `bkp_ct_rateio_20261102` e `bkp_permissoes_funcoes_20261102`) |
