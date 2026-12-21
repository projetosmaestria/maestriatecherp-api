# AnyMarket: telas, parâmetros, fila, serviço, permissões e banco (levantamento para o SAX Web)

Levantamento somente de leitura em 20/12/2026. Desktop em `../newsax` (develop, latin1). Abreviação: `FAU` = `newsax/Forms And Units`, `AM` = `FAU/_Shared/integracoes/anymarket`.
O núcleo `uIntegracaoAnyMarket.pas` (chamadas à API da AnyMarket) ficou com outro agente; aqui só aparecem os trechos dele que tocam a ativação e a fila.

---

## 1. Telas do desktop

### 1.1 Parâmetros AnyMarket (`AM/uFrmParametroAnyMarket.pas/.dfm`)

- **Quem abre**: Empresas > botão direito (PopupMenu1) > Integrações > **AnyMarket** (`FAU/_Shared/Empresas.dfm:392`, `Empresas.pas:1314-1330`). Abre para a empresa (filial) selecionada na consulta. **Não confere permissão própria** (o clique não chama `Cad.Permissao`; outros itens da mesma tela usam 315.0x).
- O form não usa DataField: carrega e grava pela classe `TParametroIntegracaoAnyMarket` (`AM/uParametroIntegracaoAnyMarket.pas`), um registro por empresa em `principal.integracao_anymarket` (`CreateEmpresa(Empresa.Codigo)`, `uFrmParametroAnyMarket.pas:897`). Leitura `uParametroIntegracaoAnyMarket.pas:222-281`, gravação `:365+` (insert/update). "Gravar" = `setAnyMarket` + fechar (`:273-277`); sem validação de campos obrigatórios.
- Botão "Ajuda" (aba Faturamento/Fulfillment) abre `https://www.xkeysti.com.br/wiki/anymarket-fulfilment/` (`:1059-1062`).

Abas e campos (dfm → coluna; carga em `getAnyMarket` `:893-1050`, gravação em `setAnyMarket` `:1126-1257`):

**Aba Dados** (`.dfm:28-390`)
| Campo (Caption) | Coluna | Observação |
|---|---|---|
| Integração Ativa (`ckbIntegracao`) | `ATIVO` S/N | liga a integração na empresa; condiciona tudo (fila, menus, pendências) |
| Integração Automática Ativa | `INTEGRACAO_AUTOMATICA` S/N | o serviço processa a fila e pedidos (ver 3.3) |
| URL de acesso | `URL` | |
| Token | `TOKEN` | credencial (não copiar) |
| Integrar Produtos | `INTEGRAR_PRODUTO` | filtra pendência PRODUTO (`uFuncoesIntegracoes.pas:833`) |
| Integrar Preços | `INTEGRAR_PRECO_PRODUTO` | habilita o grupo Preços (`:297-300`); filtra PRECO_PRODUTO |
| Preços > Tabela de preço do produto | `TABELA_PRECO_PRODUTO_ID` | busca de tabela de preço (`:866-885`) |
| Características > Largura / Altura / Comprimento | `CARACTERISTICA_LARGURA_ID` / `_ALTURA_ID` / `_COMPRIMENTO_ID` | características do PCP usadas como medidas do produto |

**Aba Estoques** (`.dfm:392-753`)
| Campo | Coluna | Observação |
|---|---|---|
| Integrar Estoque | `INTEGRAR_ESTOQUE` | habilita setores, fórmula e "Sincronizar estoque" (`:290-295`); filtra ESTOQUE_PRODUTO |
| Setores de estoque (grade Item/Setor/Descrição) | tabela `integracao_anymarket_setor_est` | apaga e regrava tudo ao gravar (`:1217-1231`); setor repetido é recusado (`:450`) |
| Sincronizar Estoque (Real / Atual / Customizado) | `SINCRONIZAR_ESTOQUE` enum ESTOQUE_REAL/ESTOQUE_ATUAL/ESTOQUE_CUSTOMIZADO | `:967-972`, `:1179-1184` |
| Estoque Customizado (lista de 10 marcações) | `FORMULA_ESTOQUE` varchar(200) | texto da fórmula montado pelas marcações (`:1196-1213`): (+) Estoque geral `+funEstoqueGeral`, (+) Pedido de compra `+funProdCompra`, (+) Montagem `+funAcabEmMont`, (-) Pedido de venda `-funProdVenda`, (-) OS aprovada `-funProdOrdemServico`, (+/-) Transferência `+funMvtoTransferenciaEnt-funMvtoTransferenciaSai`, (-) Empenho `-funAjusteEmpenhoProducao`, (-) Lotes de montagem `-funSubEmMont`, (-) Pedido de montagem `-funSubEmPed`, (-) Orçamento de venda `-funProdOrcamentoVenda` |
| Sincronizar Produtos por (SKU / ID) | `SINCRONIZAR_PRODUTO_ESTOQUE` enum SKU/PARTNER_ID | "ID" grava `PARTNER_ID` |

**Aba Pedidos** (`.dfm:755-1276`)
| Campo | Coluna | Observação |
|---|---|---|
| Sincronizar Pedidos / Sincronizar Orçamentos | `SINCRONIZAR_PEDIDOS`, `SINCRONIZAR_ORCAMENTOS` | |
| combo ORCAMENTOS/PEDIDOS | `SINCRONIZAR_PEDIDOS_ORCAMENTOS` enum ORCAMENTO/PEDIDO | gera como orçamento ou pedido |
| Sincronizar Pedidos (Fulfillment) | `SINCRONIZAR_PEDIDOS_FULFILLMENT` | |
| Sincronizar Cancelados | `SINCRONIZAR_CANCELADOS` | |
| Cancelar Pedidos (Aprovados) | `CANCELAR_PEDIDOS` | |
| Data do Pedido (Data atual / Data padrão AnyMarket) | `DATA_PEDIDO` enum DATA_ATUAL/DATA_ANYMARKET | |
| Tabela de preço | `TABELA_PRECO_PEDIDO_ID` | |
| Tipo de recebimento padrão | `TIPO_RECEBIMENTO_PEDIDO_ID` | |
| Forma de pagamento padrão | `FORMA_PAGAMENTO_PEDIDO_ID` | |
| Setor padrão | `SETOR_PEDIDO_ID` | |
| Tipo de pedido padrão | `TIPO_PEDIDO_ID` | |
| Separar Produtos Automaticamente | `SEPARAR_PRODUTOS_PEDIDO` | |
| Atualizar pedido para ENVIADO ao faturar | `ATUALIZA_PEDIDO_ENVIADO_FATURAR` | ao faturar cria/atualiza o rastreio e enfileira RASTREIO_TRANSPORTADORA (`uFuncoesIntegracoes.pas:743-788`) |
| Integrar Estoque ao sincronizar pedidos/orçamentos | `INTEGRA_ESTOQUE_SINCRONIZAR_PED` | |
| Integrar Transportadora por Estado/Região | `INTEGRA_TRANSPORTADORA_ESTADO` | usa `fornecedor_anymarket_estados` (`uFornecedor.pas:570-585`) |
| Atualizar Pedido ao processar CONEMB / OCORREN | `ATUALIZAR_PEDIDO_CONEMB`, `ATUALIZAR_PEDIDO_OCORREN` | `uFrmImportacaoArquivoConemb.pas:558-569`, `uFrmImportacaoArquivoOcorren.pas:161-169` |
| Remover Pedidos da Fila (FEED) | `REMOVER_PEDIDO_FILA` (padrão S) | |
| Sincronizar Produtos por (SKU / ID) | `SINCRONIZAR_PRODUTO_PEDIDO` enum SKU/PARTNER_ID | |
| Integrar Nome / Endereço do cliente pelo endereço de cobrança | `NOME_CLIENTE_BILLING_ADDRESS`, `ENDERECO_CLIENTE_BILLING_ADDRES` | |
| Integrar Impostos do produto (IPI) | `CALCULAR_IPI_PEDIDO` | dica: alíquota pela regra de IPI do NCM e filial (`.dfm:1266-1274`) |

**Aba Faturamento/Fulfillment** (`.dfm:1278-1571`; nomes "MagaLu" mas valem para o fulfillment da AnyMarket)
| Campo | Coluna |
|---|---|
| Integrar Faturamentos Fulfillment | `MAGALU_FULFILLMENT` |
| Notificar Avisos de Faturamento | `AVISO_FATURAMENTO_MAGALU` (liga o Timer1 de avisos no login, `FAU/u_login.pas:3140-3146`) |
| Transação / Série / Plano de contas | `TRANSACAO_MAGALU_FULFILLMENT_ID`, `SERIE_MAGALU_FULFILLMENT_ID`, `PLANO_MAGALU_FULFILLMENT_ID` |
| Enviar Faturamento pelo WhatsApp | `ENVIAR_FATURAMENTO_WHATSAPP` |
| Remover da Fila Pedido Sem Endereço | `REMOVE_FULFILLMENT_SEM_ENDERECO` |

**Aba Vendedores** (`.dfm:1573-1934`) → tabela `vendedores_sax_anymarket` (apaga e regrava, `:1233-1255`)
| Coluna da grade | Coluna | Valores |
|---|---|---|
| Código/Nome (vendedor SAX) | `USUARIO_ID` | busca de vendedor (`:1259-1264`, `:399-416`) |
| AnyMarket ID | `ANYMARKET_ID` varchar(20) | id do canal/vendedor na AnyMarket |
| Gerar Parcela (PARCELA ÚNICA / TODAS PARCELAS) | `GERAR_PARCELA` enum UNICA/TODAS | `_Shared/enumerados/uEnumTipoGeracaoParcelaIntegracao.pas:11-12` |
| Tipo de Anúncio (Todos / ML Clássico / ML Premium) | `TIPO_ANUNCIO` enum TODOS/MERCADOLIVRE_CLASSICO/MERCADOLIVRE_PREMIUM | `uEnumTipoAnuncioVendedorAnyMarket.pas:11-13` |
| Preencher Frete (SIM/NÃO) | `PREENCHER_FRETE` S/N | |
Uso: `TUsuario.CreateUsuarioVendedorAnyMarket` / `...TipoAnuncioAnyMarket` (`_Shared/entidade/uUsuario.pas:642-650`, `:807-820`).

**Aba FTP** (`.dfm:1936-2017`): Servidor, Usuário, Senha, URL Imagens, Utilizar SSL, Utilizar TLS → `SERVIDOR_FTP`, `USUARIO_SERVIDOR_FTP`, `SENHA_SERVIDOR_FTP` (credencial), `URL_IMAGENS_FTP`, `SSL_SERVIDOR_FTP`, `TLS_SERVIDOR_FTP`. As fotos sobem por FTP e a AnyMarket lê pela URL (envio em `uIntegracaoAnyMarket.pas:2634-2644`).

Coluna da tabela sem uso no desktop: `TABELA_PRECO_ID` (nem lida nem gravada pela classe).

### 1.2 Configuração AnyMarket do produto / da grade (`AM/uFrmProdutoFilialAnyMarket.pas/.dfm`)

- **Quem abre**: Produtos > botão direito > AnyMarket > **Produto/Parâmetros...** (`FAU/_Shared/Produtos.dfm:4966-4971`, `Produtos.pas:4505-4515`, `CreateProduto`); Grades > botão direito > AnyMarket > **Produto/Parâmetros...** (`Grades.dfm:1132-1137`, `Grades.pas:735-745`, `CreateGrade`). O submenu só aparece com a integração ativa em alguma empresa (`Produtos.pas:2234`, `Grades.pas:602`). Sem conferência de permissão.
- Combo **Filial**: só empresas com `integracao_anymarket.ATIVO='S'` (`:582-620`). Cada filial guarda seus dados em memória; ao trocar grava a anterior na lista (`:374-383`).
- Campos (produto → `publico.produto_anymarket_filial`; grade → `publico.grade_anymarket_filial`):
  - Ativo → `INTEGRAR_ANYMARKET` S/N
  - Atualizar Produto → `ATUALIZAR_CADASTRO_PRODUTO` S/N (condição da pendência PRODUTO/GRADE: `uProduto.pas:323-330`, `uGrade.pas:239-246`)
  - Controle de Preço → `CONTROLE_PRECO` enum SKU ("Manual pelo SKU") / SKU_MARKETPLACE ("Manual pelo anúncio") / COST ("Automático pela mudança do custo") (`:449-452`, `:494-498`)
  - Cross-Docking > Prazo Adicional → `PRAZO_ADICIONAL` int(3)
  - Códigos (lista Tipo Código SKU/ID + Código) → `publico.produto_anymarket_ids` / `grade_anymarket_ids` (`ANYMARKET_ID`, `TIPO_CODIGO`, `EMPRESA_ID`); código vazio e repetido recusados (`:227-257`); Excluir / Apagar Lista (`:259-285`).
- Gravar (`:292-297`): `salvarFilial` + `salvarTodos`, que **apaga todos os códigos do produto/grade de todas as filiais** e regrava (`:547-580`). O método `atualizarProdutosGrade` (copia Ativo/Atualizar da grade para os produtos dela, com pergunta) existe (`:137-225`) mas não é chamado no Gravar.
- Botões de ação (geram pendência só para a filial escolhida, com pergunta e log `CAD.LOG('5', ...)`):
  - Integrar Estoque → ESTOQUE_PRODUTO de cada setor do produto (`:299-324`)
  - Integrar Fotos → FOTO_PRODUTO (`:326-342`; só produto)
  - Integrar Produto → PRODUTO (produto) ou GRADE (grade) (`:344-372`)

### 1.3 Consultar Produtos AnyMarket (`AM/uFrmConsultaProdutoAnymarket.pas/.dfm`)

- **Quem abre**: Produtos > AnyMarket > **Consulta...** (`Produtos.dfm:4972-4974`, `Produtos.pas:3653-3660`) e Grades > AnyMarket > **Consulta...** (`Grades.dfm:1138-1140`, `Grades.pas:1494-1501`). Sem permissão.
- Filial (empresas ativas, `:386-397`), produto ou grade pré-preenchido, botão consultar: lê os códigos gravados (`getListaCodigosProdutoAnyMarket`/`...GradeAnyMarket`) e busca na AnyMarket (`getProdutosAnyMarket`), mostrando duas grades: Produto/Grade (ID, Título) e SKUs (ID, Título, PARTNER_ID, EAN) (`:302-384`; dfm `:337-410`). Texto para pesquisa filtra; botão Excel exporta as duas grades para uma pasta (`:104-141`). Só consulta, não grava.

### 1.4 Outras telas com AnyMarket
- **Integrações SAX** (`FAU/_Shared/u_IntegracaoSAXWeb.pas`): painel `PanelAnyMarket` visível com integração ativa (`:6795`). Botões: Integrar dados (`btnDadosAnyMarketClick` `:735-813`, permissão 433.50), Sincronizar pedidos (`:3614-3640`, 433.51), Excluir pendências selecionadas (`:6232-6261`, 433.52). Integrar dados percorre `pendencias_integracao` com API=ANYMARKET (selecionadas ou todas), chama `IntegrarObjeto(id, objeto, empresa)`; sucesso apaga a linha e grava log; falha grava `RESULTADO`, `DATA_INTEGRACAO` e `ID_USUARIO`.
- **Cadastro de fornecedor**, aba AnyMarket (`_Shared/forms_cadastro/u_cadastrofornecedor.pas:242-358`, visível com integração ativa `:3373`): ID da transportadora na AnyMarket (`transportadora_anymarket`) e UFs atendidas pela transportadora (`fornecedor_anymarket_estados`).
- **Consultas/relatórios** com filtro "Canal de integração = AnyMarket": Produtos (`Produtos.pas:2501-2610`, `:5762`), Relação de produtos (`RelProdutos.pas:1829-1904`, `:2670`), Impressão de pedidos em lote (`u_impressaoPedidoLote.pas:1441-1453`, `CO.ANYMARKET = "S"`).
- **Pedido**: `cad_orca.ANYMARKET` (`VENDAS/entidades/uPedido.pas:866`, `:1055`, `:2332`); `CreateIdentificacaoInternaAnyMarket` (`:1325-1330`); identificação interna repetida aceita só entre canais diferentes (`VENDAS/CadOrcamentos.pas:17205-17220`).
- **Comissão marketplace / conciliação**: `VENDAS/uFrmGestaoComissaoMarketplace.pas:438`, `form_cadastro/uFrmCadastroGestaoComissaoMarketplace.pas:177`, `_Shared/objetos/uComissaoMarketplaceUtils.pas:84-190`, `FINANCEIRO/uCadastroConciliacaoContaReceberMarketPlace.pas:2105`.
- **Ids AnyMarket nos cadastros auxiliares**: `cad_categ`, `cad_pgru`, `cad_pmar`, `subgrupos` (publico) e `setores` (principal) têm `ANYMARKET_ID`, gravado pelo retorno da integração (`salvarAnyMarket` em `uCategoriaProduto.pas:137`, `uGrupoProduto.pas:298`, `uSubGrupoProduto.pas:310`, `uMarcaProduto.pas:225`, `uSetor.pas:127`).
- `uVendedoresCupomSaxAnyMarket.pas` usa a mesma tabela `vendedores_sax_anymarket` (variante antiga, `ANYMARKET_ID` como inteiro).
- `integracoes/increazy/uIntegracaoIncreazy.pas:5` só importa a unit de parâmetros.

---

## 2. Fila (pendencias_integracao)

### 2.1 `InserePendenciaIntegracaoAnyMarket` (`FAU/_Shared/integracoes/uFuncoesIntegracoes.pas:698-994`)
- Percorre `integracao_anymarket WHERE ATIVO='S'` (opcionalmente só `AEmpresaID`) e grava **uma pendência por empresa ativa** com `InserePendenciaIntegracao(id, objeto, 'ANYMARKET', empresa, prioridade)` (`:981`; genérica em `:84-121`: `INSERT ... ON DUPLICATE KEY UPDATE data_cadastro`). O parâmetro `AValor` é ignorado (VALOR sempre '').
- Filtros por objeto:
  | Objeto | Condição para gerar |
  |---|---|
  | NOTA_FISCAL, XML_NOTA_FISCAL | nota com pedido, `COD_EXTERNO<>0`, `cad_orca.ANYMARKET='S'`, filial = empresa; em NOTA_FISCAL com `ATUALIZA_PEDIDO_ENVIADO_FATURAR='S'` cria/atualiza o rastreio (código = número da nota, previsão do pedido), grava histórico "Integração Anymarket" e enfileira RASTREIO_TRANSPORTADORA (`:732-795`) |
  | RASTREIO_TRANSPORTADORA | nota da empresa, pedido AnyMarket com código externo (`:796-814`) |
  | STATUS_PEDIDO | pedido AnyMarket com código externo (`:815-825`) |
  | PRODUTO | `INTEGRAR_PRODUTO='S'` e `produto_anymarket_filial` com INTEGRAR e ATUALIZAR_CADASTRO = S (`:826-843`) |
  | PRECO_PRODUTO | `INTEGRAR_PRECO_PRODUTO='S'` e produto com INTEGRAR_ANYMARKET='S' (`:844-859`) |
  | ESTOQUE_PRODUTO (id = setor_produto) | `INTEGRAR_ESTOQUE='S'`, produto marcado na filial e setor em `integracao_anymarket_setor_est` (`:860-876`) |
  | GRADE | `grade_anymarket_filial` com INTEGRAR e ATUALIZAR = S (`:877-888`) |
  | MARCA/GRUPO/SUBGRUPO/CATEGORIA_PRODUTO | `NO_SITE` marcado (`:889-933`) |
  | SETOR_ESTOQUE | setor com `SITE` marcado (`:934-946`) |
  | FOTO_PRODUTO, FOTO_GRADE | sem filtro |
- Prioridade = posição na lista + 1 (`:960-979`): FORNECEDOR 1, TABELA_PRECO 2, CONDICAO_PAGAMENTO 3, CLIENTE 4, MARCA 5, CATEGORIA 6, GRUPO 7, SUBGRUPO 8, PRODUTO 9, STATUS_PRODUTO 10, PRECO 11, ESTOQUE 12, FOTO_PRODUTO 13, GRADE 14, FOTO_GRADE 15, STATUS_GRADE 16, STATUS_PEDIDO 17, XML_NOTA_FISCAL 18, NOTA_FISCAL 19, RASTREIO 20. SETOR_ESTOQUE não está na lista → prioridade 0.
- Defeitos a não copiar: em RASTREIO, STATUS_PEDIDO e MARCA a condição falsa usa `Exit` (sai do laço e não avalia as demais empresas) em vez de pular (`:811`, `:822`, `:894`); falha do insert mostra MessageDlg e vai ao log.

### 2.2 Chamadores (grep por pasta; nada em FINANCEIRO além da conciliação, nem em PCP/PDV/CRM/GESTAOVENDAS/CONTABIL/ARMAZEM/PROJETO/RELATORIO)
| Objeto | Onde |
|---|---|
| PRODUTO | `_Shared/CadProdutos.pas:6810` (gravar produto), `AlteraGrupoProd.pas:1767`, `u_cadastroGrade.pas:1724` (produtos da grade), `CadEmpresa.pas:8155/8190` (importação), `VENDAS/ReajustePrecos.pas:886`, `uFrmProdutoFilialAnyMarket.pas:351` |
| PRECO_PRODUTO | `CadProdutos.pas:7332`, `ReajustePrecos.pas:819/980` |
| ESTOQUE_PRODUTO | `CadProdutos.pas:6947`, `FuncoesProdutos.pas:1603` (movimento de estoque por setor), `u_cadastroGrade.pas:9644`, `uFrmProdutoFilialAnyMarket.pas:312` |
| FOTO_PRODUTO | `CadProdutos.pas:7316`, `uFrmImportarProdutoPrecode.pas:225`, `uFrmProdutoFilialAnyMarket.pas:333` |
| GRADE / FOTO_GRADE | `u_cadastroGrade.pas:1714/1727`, `CadEmpresa.pas:8181`, `uFrmProdutoFilialAnyMarket.pas:363` |
| MARCA / GRUPO / SUBGRUPO / CATEGORIA / SETOR_ESTOQUE | `CADPRODMARCAS.pas:158`, `CadProdGrupos.pas:203`, `CADSUBGRUPOSPROD.pas:137`, `CadCategoria.pas:93`, `CADSETORES.pas:234` |
| NOTA_FISCAL + XML_NOTA_FISCAL | `VENDAS/FuncoesVendas.pas:674-675`, `:1052-1053`, `:10079-10080`, `VENDAS/NFe.pas:1603/1605`, `_Shared/uFaturamentoUtils.pas:7186-7187` |
| RASTREIO_TRANSPORTADORA | `VENDAS/CodigoRastreamento.pas:271`, `VENDAS/Expedicoes.pas:641` (entregue; a variável `rastreioID` tem a atribuição comentada em `:593`, conferir), `uFrmImportacaoArquivoConemb.pas:562`, `uFrmImportacaoArquivoOcorren.pas:165`, a própria função (`:785`) |
| STATUS_PEDIDO (cancelamento) | `VENDAS/ORCAMENTOS.pas:9164` |

### 2.3 Processamento
- Manual: Integrações SAX (1.4).
- **Serviço** `newsax/ServiceIntegracao/uPrincipal.pas:1973-2042`, dentro de `TimerIntegracaoAutomaticaTimer` (intervalo `TEMPO_INTEGRACAO_AUTOMATICA_SEGUNDOS`, padrão 375 s; ligado por `INTEGRACAO_AUTOMATICA_ATIVA` do arquivo de configuração, `:3935`, `:3960`):
  - condição: `TIntegracaoAnyMarket.isIntegracaoAutomaticaAtiva` = existe `integracao_anymarket.INTEGRACAO_AUTOMATICA='S'` **sem conferir ATIVO** (`uIntegracaoAnyMarket.pas:4443-4454`) e não há execução em andamento (`integracao_automatica`, última com API=ANYMARKET, `uPrincipal.pas:4146-4156`);
  - grava `integracao_automatica` (DADOS/PEDIDOS = INTEGRADO/FALHA_AO_INTEGRAR, MENSAGEM, DATA_TERMINO);
  - dados: se há pendência ANYMARKET (`isPossuiDadosParaIntegrar`, `:4470-4484`, sem filtro de empresa) cria o form Integrações SAX e "clica" em Integrar dados;
  - pedidos: sempre `sincronizarPedidos(0, nil, true)` (o teste "há pedidos" está desligado: `if true then`, `:2008`).
- `isIntegracaoAtiva(empresa)` (`:4425-4441`): `ATIVO='S'`, usada para menus (login `u_login.pas:4396`).

---

## 3. Permissões
`newsax/Resources/Permissoes/PERMISSOES.xml`, `<Chave Item="433">` "Integrações SAX" (posição do `<Item>` = função):
| Código | Nome no XML | Uso |
|---|---|---|
| 433.50 | Integrar Objetos AnyMarket | `u_IntegracaoSAXWeb.pas:743` |
| 433.51 | Sincronizar Pedidos AnyMarket | `:3619` |
| 433.52 | Excluir Pendências AnyMarket | `:6234` |
Parâmetros (Empresas > Integrações > AnyMarket), Produto/Parâmetros e Consulta **não conferem permissão** no desktop. No SAX Web o padrão das integrações refeitas é 1014.01 (Parâmetros das integrações), ex.: Xkey Marketplace (`api/utils/integracoes_catalogo.js:84`).

## 4. Parâmetros ZCAD lidos
- Nenhum `ZCAD_*` nas três telas (`grep` = 0).
- Núcleo: `ZCAD_PARADEFINICAO_KILO_GRAMA` (peso em gramas quando = 2, `uIntegracaoAnyMarket.pas:1658`), `ZCAD_PARAGRAVAR_FOTO` e `ZCAD_PARAFOTOS` (fotos em pasta, `:2634-2644`), `ZCAD_EMPRRAZAO_SOCIAL` (cabeçalho de relatório, `:1938`); `FEmpresa.TipoRecebimentoPrecode` também é lido no núcleo. `ZCAD_PARANOTIFICAR_AVISO_AGENDA` entra no timer de avisos junto com o fulfillment (`u_login.pas:3138`).
- Toda a configuração própria fica em `integracao_anymarket` (por empresa), não em `principal.parametros`/`empresas`.

---

## 5. Banco (local engepad, MySQL 5.6, 127.0.0.1:3307)

Tabelas existem só em `engepad_*` e `demo_*`; **todas vazias** nas duas bases.

| Tabela | Linhas | PK / índices / FKs | Vínculos |
|---|---|---|---|
| `engepad_principal.integracao_anymarket` | 0 | PK ID; **sem índice/único em EMPRESA_ID** (um registro por empresa só pela aplicação); sem FK | EMPRESA_ID→empresas; TABELA_PRECO_PEDIDO_ID/TABELA_PRECO_PRODUTO_ID→tabelas de preço; TIPO_RECEBIMENTO_PEDIDO_ID; FORMA_PAGAMENTO_PEDIDO_ID; SETOR_PEDIDO_ID→setores; TIPO_PEDIDO_ID; CARACTERISTICA_*_ID; TRANSACAO/SERIE/PLANO_MAGALU_FULFILLMENT_ID; coluna sem uso TABELA_PRECO_ID. charset latin1 |
| `engepad_principal.integracao_anymarket_setor_est` | 0 | PK ID; KEY (INTEGRACAO_ANYMARKET_ID, SETOR_ESTOQUE_ID) chamado `UNQ_...` mas **não único**; FK→integracao_anymarket ON DELETE CASCADE; FK→setores(CODIGO) ON DELETE CASCADE | |
| `engepad_principal.vendedores_sax_anymarket` | 0 | PK ID; **sem índice e sem FK** | USUARIO_ID→publico.cad_vend; INTEGRACAO_ANYMARKET_ID (nulo permitido) |
| `engepad_publico.produto_anymarket_filial` | 0 | PK ID; **sem único (PRODUTO_ID, EMPRESA_ID)**, sem índice | PRODUTO_ID→cad_prod, EMPRESA_ID |
| `engepad_publico.grade_anymarket_filial` | 0 | PK ID; sem único/índice | GRADE_ID→grade, EMPRESA_ID |
| `engepad_publico.produto_anymarket_ids` | 0 | PK ID; UNIQUE (PRODUTO_ID, ANYMARKET_ID, EMPRESA_ID) (sem TIPO_CODIGO) | TIPO_CODIGO enum SKU/ID padrão ID |
| `engepad_publico.grade_anymarket_ids` | 0 | PK ID; **sem único** | |
| `engepad_publico.transportadora_anymarket` | 0 | PK ID; FK FORNECEDOR_ID→cad_forn ON DELETE CASCADE | ANYMARKET_ID varchar(100) |
| `engepad_publico.fornecedor_anymarket_estados` | 0 | PK ID; FK→cad_forn (sem regra = RESTRICT); charset utf8 | ESTADO char(2) |

Colunas ANYMARKET em outras tabelas:
- `principal.cad_orca.ANYMARKET` enum('S','N'): 2.859 pedidos, **0 com 'S'**; `COD_EXTERNO` bigint indexado.
- `principal.setores.ANYMARKET_ID`: 23 setores, todos nulos.
- `publico.cad_categ` (8), `cad_pgru` (48), `cad_pmar` (86), `subgrupos` (275): `ANYMARKET_ID` todos nulos. (Há também `bkp_cad_pgru_20261105`.)
- Enum com 'ANYMARKET': `pendencias_integracao.API`, `integracao_automatica.API`, `aviso_nota_fiscal_fulfillment.API`, `aviso_pedido_fulfillment.API`, `comissao_marketplace.API_INTEGRACAO` — todas com 0 linhas AnyMarket (pendencias_integracao está vazia por completo; integracao_automatica 0).
- `pendencias_integracao`: UNIQUE (OBJETO, ID_OBJETO, EMPRESA_ID, VALOR, tabela_preco_id, API); índice (API, EMPRESA_ID); FK EMPRESA_ID→empresas CASCADE; o enum OBJETO já tem todos os objetos usados pela AnyMarket.

Contagens pedidas: pedidos AnyMarket em cad_orca = 0; pendências API=ANYMARKET = 0; empresas com integração ativa = 0 (nenhum registro). Órfãos/zerados: não há vínculos para medir (tabelas vazias); a base de testes não permite validar dados reais — será preciso uma base de cliente que use a AnyMarket (ou dados gerados no demo).

Pontos para a revisão do banco: falta único em `integracao_anymarket.EMPRESA_ID`, `produto_anymarket_filial (PRODUTO_ID, EMPRESA_ID)`, `grade_anymarket_filial (GRADE_ID, EMPRESA_ID)`, `grade_anymarket_ids`; índice "UNQ" dos setores não é único; `vendedores_sax_anymarket` sem índice; `TABELA_PRECO_ID` sem uso; senhas/tokens em texto puro.

---

## 6. O que já existe no SAX Web

### API (`../api`)
- `utils/integracoes_catalogo.js:86`: AnyMarket no catálogo da Loja de integrações como `desktop(...)` (ainda não refeita; flag = `integracao_anymarket`; caminho do desktop). Modelo de refeita: `plug4market` em `:79-84` (`web: 'refeita'`, tela `param/integracoes/xkey-marketplace`, permissão 1014.01).
- `scripts_banco/script_integracao_empresa.sql:143-145`: copia `integracao_anymarket.ATIVO` para `integracao_empresa`.
- Fila gerada pela web como o desktop:
  - `services/geral/cadastro_integracoes.js:48,67,78,91,96`: MARCA (5), GRUPO (7), SUBGRUPO (8), CATEGORIA (6) com `site`; `controllers/geral/categoria.js:45`.
  - `services/estoque/integracoes.js:116-124`: ESTOQUE_PRODUTO (prioridade 12) com INTEGRAR_ESTOQUE, setor e produto marcados.
  - `services/vendas/produto_alteracao/integracoes.js:132`: PRODUTO (9) por `produto_anymarket_filial` (INTEGRAR + ATUALIZAR, INTEGRAR_PRODUTO).
  - `services/compras/conemb/gravacao.js:36-57`, `services/vendas/ocoren/importacao.js:303`, `services/vendas/expedicoes/entrega.js:102-121` + `tabelas.js:43`: RASTREIO_TRANSPORTADORA (20).
- Vínculos que bloqueiam exclusão: `controllers/financeiro/tipo_recebimento.js:68`, `forma_pagamento.js:336`, `plano_financeiro.js:141`, `services/vendas/tipo_pedido.js:36`, `controllers/compra/setor.js:47,89`, `services/compras/fornecedor.js:335,338` (dados próprios do fornecedor).
- Consultas: comissão marketplace (`services/vendas/gestao_comissao_marketplace/{calculo,consulta,recalculo,tabelas}.js`), conciliação marketplace (docs), relatório de produtos (`services/estoque/relatorio_produtos.js:69`), impressão de pedidos em lote (`services/vendas/impressao_pedido_lote/tabelas.js:43`), alteração dinâmica de produto (`services/vendas/produto_alteracao/consulta.js:21-23`).
- Pendências de integração (tela genérica): `controllers/geral/pendencias_integracao.js` (consulta 433.108/433.112/1014.01; reprocessar/excluir hoje só ProJuris e módulos).
- **Não existe**: controller/serviço de parâmetros AnyMarket, cliente HTTP da AnyMarket, processamento da fila ANYMARKET, sincronização de pedidos, cron. Padrão a seguir: `controllers/integracao/plug4market*.js` + `services/integracao/plug4market/` (cliente_http, conexao, configuracao, cron, estoque, fila, log, pedidos, precos, retorno).

### Front (`../saxweb3.0`)
- Só textos de ajuda: `app/Views/general/brands/form.php:57`, `app/Views/general/categories/form.php:55`, `public/dist/js/general/categories/form/principal.js:7`.
- Não há tela AnyMarket. Modelos: `app/Controllers/Param/Integracoes.php` (pendências `:198-232`), telas `app/Views/param/integracoes/xkey_marketplace.php` + `xkey_marketplace_pedidos.php` (controller `XkeyMarketplace`, rotas `app/Config/Routes.php:1259-1262`), `magento2*.php`, `lojaintegrada*.php`.
