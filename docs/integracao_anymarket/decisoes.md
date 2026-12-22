# Integração AnyMarket — decisões (20/12/2026)

Pedido: "migre a integração com anymarket". Alteração sem chamado: "Melhoria interna: integração com a AnyMarket no
SAX Web (como no desktop)". Levantamento: `01_desktop_nucleo.md` (núcleo `uIntegracaoAnyMarket.pas`),
`02_desktop_telas_banco.md` (telas, fila, serviço, permissões e banco) e `03_api_anymarket.md` (API atual da AnyMarket).
Todas as decisões abaixo foram aprovadas como recomendadas em 20/12/2026.

## Decisões
1. **Etapas**: (1) configuração, pedidos e retorno (nota, XML, rastreio, conclusão, cancelamento), estoque e preço;
   (2) catálogo (produto, grade, marca, categorias, locais de estoque, fotos); (3) faturamento automático do Full.
2. **Leitura dos pedidos pelo feed** (`GET /v2/orders/feeds` → `GET /v2/orders/{id}` → `PUT /v2/orders/feeds/{id}`) a
   cada 5 minutos, como no desktop; webhook (`/v2/callbacks/rules`) numa etapa seguinte.
3. **Autenticação**: `gumgaToken` (v2) + header `platform`, gravado cifrado (AES-256-GCM) em `CREDENCIAIS_WEB`, como
   na Loja Integrada; cliente HTTP preparado para o OAuth2 da v3. 429 tratado; novas tentativas em 5, 15, 60 e 240
   minutos.
4. **Quem processa**: `PROCESSADO_POR = 'WEB'` por empresa; ao gravar "SAX Web" a tela desliga `INTEGRACAO_AUTOMATICA`
   da empresa (o serviço do desktop não importa em dobro). Pedido já importado pelo desktop (`cad_orca.ANYMARKET='S'`,
   `ID_INTERNA` = id AnyMarket, mesma filial) é adotado, não duplicado.
5. **Situação do pedido**: PENDING → orçamento (EA); PAID_WAITING_SHIP → pedido (AI); orçamento pago depois é aprovado
   (versão conferida); CANCELED → cancelado se ainda não faturado; as opções "pedidos" e "orçamentos" funcionam juntas
   (o desktop deixava os PENDING de fora e reimportava o pedido sem nota).
6. **Cliente já cadastrado**: só os campos vazios são preenchidos; o endereço de entrega vai só no pedido.
7. **Intermediador**: `fornecedor_marketplaces_ids` (MARKETPLACE='ANYMARKET') por marketPlace, depois marketPlaceId,
   depois accountName (o desktop terminava sempre no accountName). Sem intermediador o pedido fica pendente com o aviso
   "Intermediador sem cadastro" (dado fiscal da NF-e).
8. **Vendedor** por marketplace + tipo de anúncio (`vendedores_sax_anymarket`), com o tipo de anúncio calculado antes
   da busca; sem vendedor ligado entra o vendedor padrão com aviso no pedido.
9. **Rateios** de desconto, frete e outras despesas proporcionais ao valor de cada item (corrige o desconto da Shopee).
10. **Padronizado (kit)** no pedido desmembrado nos itens, valor na proporção dos preços (como na Loja Integrada).
11. **Estoque**: soma dos setores marcados (`integracao_anymarket_setor_est`), modos real, atual e customizado; estoque
    por local da AnyMarket (`stockLocalId`) na etapa 2.
12. **Preço** conforme `definitionPriceScope`: COST (custo no `PUT /v2/stocks`), SKU (preço do SKU) ou SKU_MARKETPLACE
    (`PUT /v2/skus/marketplaces/prices`, campo `discountPrice` sem o espaço do desktop).
13. **Fotos** (etapa 2) pela URL pública servida pela API, sem o FTP do cliente.
14. **Full** (etapa 3, depende do faturamento de saída web); até lá o pedido Full entra como pedido (AI) com o aviso
    "faturar manualmente".
15. **Permissões**: 1014.01 (ou 315) para a configuração; 433.50 (integrar dados), 433.51 (sincronizar pedidos) e
    433.52 (excluir pendências), os mesmos códigos do desktop. Sem código novo.
16. **Banco** (script `script_integracao_anymarket.sql`): únicos em `integracao_anymarket.EMPRESA_ID`,
    `produto_anymarket_filial (PRODUTO_ID, EMPRESA_ID)`, `grade_anymarket_filial (GRADE_ID, EMPRESA_ID)` e
    `grade_anymarket_ids` (repetidos removidos antes, órfãos → NULL); índice em `vendedores_sax_anymarket`; colunas
    `CREDENCIAIS_WEB` e `PROCESSADO_POR`; tabela `pedido_anymarket` (pedidos lidos e tentativas).
17. **Telas**: Integrações > AnyMarket (página única com cards por empresa), Pedidos lidos da AnyMarket, fila de envio,
    Mais ações de Produtos/Grades > AnyMarket (vínculo e códigos por filial), cartão AnyMarket no fornecedor
    (transportadora e UFs) — campos só com a integração ativa.
18. **Fora**: CONEMB/OCOREN por FTP, fila FEED, Protheus WMS, CorpEM e a consulta de produtos da AnyMarket (volta na
    etapa 2 se necessária).
19. **Testes**: simulador no demo (`demo/anymarket_simulado.js`); sandbox da AnyMarket quando houver token.

## Em aberto
- Cliente que usa a AnyMarket hoje e base para conferir (só leitura): a DP tem pedidos AnyMarket só até 11/2025.
- Token de sandbox (v2) ou credenciais OAuth (v3).

## Etapa 2 — catálogo (feita em 20/12/2026)
Serviços em `services/integracao/anymarket/` (`catalogo.js`, `catalogo_dados.js`, `fotos.js`, `enfileirar.js`), na mesma
fila (`pendencias_integracao`, prioridades do desktop: setor 0, marca 5, categoria 6, grupo 7, subgrupo 8, produto 9,
preço 11, estoque 12, foto do produto 13, grade 14, foto da grade 15).

- **Quando entra na fila**: como no desktop (`InserePendenciaIntegracaoAnyMarket`): cadastro e fotos de produtos e grades
  e setores com SITE = S, nos cadastros da web; marca, grupo, subgrupo e categoria pela rotina comum dos cadastros.
  Cadastro só com "Enviar o catálogo" (`INTEGRAR_PRODUTO`) e o registro marcado na empresa com "Integrar" e "Atualizar
  cadastro"; fotos com o registro marcado. Variação de grade marcada vai como GRADE / FOTO_GRADE. "Enviar agora"
  (Mais ações > AnyMarket) põe também o catálogo e as fotos.
- **Auxiliares** (marca, categoria, grupo, subgrupo, local de estoque): o id gravado (`ANYMARKET_ID`) é conferido com
  PUT; sem id ou 404, procura pelo partnerId e só então cria (o desktop repetia o POST). partnerId por tipo (`cat-`,
  `grp-`, `sub-`, `var-`; marca pelo código) para grupo e subgrupo não colidirem; o partnerId antigo (só o número) com o
  mesmo nome é aceito.
- **Produto**: procura pelo SKU (partnerId) antes de criar; existente com "Atualizar cadastro" recebe PATCH do produto e
  do SKU (título, EAN, ativo); sem ele, só grava os códigos. EAN só com GTIN válido (8, 12, 13 ou 14 dígitos);
  `priceFactor` = 1 + LBC/100; promoção vencida não vai. O id do SKU fica em `produto_anymarket_ids` (TIPO_CODIGO = ID).
- **Grade**: produto com variações (tipos `var-<característica>` e valores), um SKU por variação; variação inativa vai
  com `active: false`; o id do produto fica em `grade_anymarket_ids`.
- **Fotos** pela URL pública da API (`ANYMARKET_URL_FOTOS` ou `API_URL_PUBLICA`, com `/cnpj/<cnpj>`), com a versão (MD5)
  na URL: troca só o que mudou; imagens de fora do SAX saem na 1ª sincronização; imagem que a AnyMarket não baixa
  (status ERROR) volta como erro na fila. Sem o FTP do desktop.
- **Estoque por local** (`ESTOQUE_POR_LOCAL = 'S'`): uma linha por setor com o `stockLocalId` do setor; sem ela, a soma.
- **Medidas** pelas características escolhidas na integração (largura, altura, comprimento).
- **Consulta de produtos da AnyMarket** (decisão 18 revista): paginada (até 100 por vez), filtro pelo SKU e busca no
  título da página, com o produto do SAX ligado ou a sugestão pelo código; "ligar" grava os códigos (422 se já são de
  outro registro).
- **Fila**: pendência com erro renovada pelo SAX depois da última tentativa é tentada já.
- **Pendente**: a numeração da versão do desktop (`script_integracao_anymarket_catalogo.sql`, "a reservar"), as telas
  do front, a wiki e a novidade; `ANYMARKET_ID` dos cadastros auxiliares é um só para todas as empresas (como no
  desktop): empresas com contas AnyMarket diferentes conferem o id pelo PUT e, no 404, procuram de novo pelo partnerId.

## Etapa 3 — faturamento automático do Full (aprovada em 21/12/2026, todas como recomendado)

Serviço em `services/integracao/anymarket/faturamento.js`, chamado pela importação (`pedidos.js`) logo depois de gravar
o pedido e pelo "Faturar agora" (o reprocessar da tela de pedidos, 433.51). Como o desktop (`uIntegracaoAnyMarket.pas`,
l. 4713-4905), com os defeitos dele corrigidos.

1. **Quando**: pedido Full (fulfillment com INVOICED, PAID_WAITING_DELIVERY ou CONCLUDED) da Magalu ou do Mercado Livre,
   com "Importar os pedidos do Full" e "Faturar o Full automaticamente" (`MAGALU_FULFILLMENT`, que o desktop gravava e
   não lia). Os demais marketplaces seguem com o aviso "faturar manualmente".
2. **Configuração**: quadro "Faturamento do Full" com transação, série e plano (`TRANSACAO_/SERIE_/PLANO_MAGALU_FULFILLMENT_ID`,
   os mesmos para os dois marketplaces, como o desktop), conferidos na empresa da integração (transação de venda/saída
   ativa). Sem script de banco nem versão do desktop.
3. **Como fatura**: o serviço único `services/vendas/faturar_pedido` em modo integração (aceita o fulfillment, sem a
   conferência de crédito, como usuário do sistema), o mesmo do Full do Xkey Marketplace (PR api #165, já na master).
4. **Com a chave do marketplace** (`invoice.accessKey`): a nota leva o número, a chave e a data dele, não é transmitida,
   e o XML vem do `invoiceLink` (nota autorizada, protocolo e ambiente do XML, XML em `xml_fatur`). Sem o XML: só a chave
   e a pendência "XML pendente"; o "Faturar agora" baixa de novo.
5. **Sem a chave**: o número da própria série e a transmissão pelo caminho do Gerenciador de faturamentos (SysNF quando a
   empresa usa; senão o serviço do desktop). Falha: pendência e "Faturar agora" transmite de novo.
6. **Retorno à AnyMarket**: a nota do marketplace fica marcada como avisada (`RETORNO_NOTA_ID`/`RETORNO_XML_NOTA_ID`) e não
   volta para ela; a nota emitida pelo SAX volta como qualquer outra.
7. **Nota em dobro**: antes de faturar confere `pedidos_nf`, `cad_nf.PEDIDO` (saída) e a chave; achou, não fatura de novo.
8. **Falha**: o pedido continua importado; aviso em `aviso_pedido_fulfillment` / `aviso_nota_fiscal_fulfillment` com a
   API `ANYMARKET` (o desktop gravava `aiPrecode` no da transmissão), pendência "Faturamento do Full: ..." na linha e, com
   `AVISO_FATURAMENTO_MAGALU`, o sino de quem tem a 433.51. Pedido cancelado não é faturado.
9. **Estoque e financeiro** pela transação; plano da configuração; separação marcada completa antes de faturar.
10. **Full antigo** (importado com "faturar manualmente"): não é faturado sozinho; a linha oferece "Faturar agora".
11. **WhatsApp** (`ENVIAR_FATURAMENTO_WHATSAPP`): a nota do Full **não** é enviada ao cliente pelo WhatsApp, porque o
    marketplace nem sempre manda o telefone dele (decisão revista em 21/12/2026). A opção sai da tela e a web não lê nem
    grava a coluna.
12. **Entrega** no mesmo ramo `tarefa/integracao-anymarket`; simulador com a nota do Full (com chave, XML indisponível e sem
    nota) e `demo/testar_anymarket.js` com os quatro caminhos.

## Etapa 4 — pedidos em tempo real (webhook), aprovada em 21/12/2026 (todas como recomendado)
Código: `services/integracao/anymarket/webhook.js`, `controllers/integracao/anymarket_webhook.js`; testes em
`test/geral/anymarket_webhook.test.js` e na seção "Tempo real" de `demo/testar_anymarket.js`.

1. **Escopo**: só as notificações de pedido (`ORDER`, todas as situações). Produto, anúncio, perguntas, devoluções,
   reservas e alerta de risco ficam fora.
2. **A leitura do feed a cada 5 minutos continua**, como contingência (a AnyMarket põe no feed o que não conseguiu entregar).
3. **Endereço público**: `<API_URL_PUBLICA>[/cnpj/<cnpj>]/integracao/anymarket/webhook/<chave>`; chave aleatória por empresa
   e o código no cabeçalho `x-sax-webhook-token` (autenticação `HEADER` da regra). Chave desconhecida 404; código errado 401.
4. **Regra cadastrada pela tela** (Ativar/Desativar) em `/v2/callbacks/rules` (o `/v2/callbacks` está depreciado): `PUSH`,
   `ORDER`, `fulfillment` conforme "Importar os pedidos do Full" (atualizada ao salvar quando essa opção muda). A tela mostra
   se a regra ainda existe lá e o endereço. Sem `API_URL_PUBLICA` em HTTPS (ou a própria máquina, no demo), não ativa.
5. **Resposta imediata** (a AnyMarket espera 1,5 s) e processamento em seguida: o pedido é lido de novo
   (`GET /orders/{id}`) e processado por `pedidos.processarPedido`. Pedido desconhecido ganha a linha "Aguardando" (sem
   `STATUS_ANYMARKET`), retomada pela rotina de 5 minutos depois de 2 minutos; o que a AnyMarket não tem (404) é descartado.
6. **Repetidas e fora de ordem**: sempre o estado atual da AnyMarket; fila por empresa que não repete o pedido que espera
   a vez e trava por pedido em `processarPedido` (notificação e feed do mesmo pedido não rodam juntos).
7. **Empresa no desktop ou desligada**: a notificação recebe 200 e é ignorada; ao salvar assim com as notificações ativas,
   a tela pergunta se deve desativá-las.
8. **Permissões**: ativar/desativar com a de alterar a configuração (1014.03 ou 315.03, as mesmas do "Salvar"; a proposta
   citou 1014.02 por engano), consultar a situação com 1014.01/315.01; log de auditoria da troca. O webhook não usa login.
9. **Banco**: sem script; chave, código e id da regra cifrados em `CREDENCIAIS_WEB` com o token (`webhook_*`).
10. **OAuth2 (v3)** fora desta etapa (sem credenciais de teste).
11. **Testes**: simulador com `/v2/callbacks/rules` e o envio das notificações; jest e ponta a ponta.
12. **Entrega** no mesmo ramo `tarefa/integracao-anymarket` (PRs api #183 e saxweb3.0 #172).

Correção achada nos testes desta etapa: sem login (rotina de 5 minutos e notificações), o pedido era gravado com o
usuário 0 e falhava na chave estrangeira `cad_orca.LIG_ID_USUARIO → cad_vend`. Agora vale o logado, senão o vendedor do
pedido, senão o primeiro supervisor ativo (também na observação do cancelamento e no faturamento do Full).

## Ajuste do histórico da configuração (21/12/2026)
O histórico de alterações da configuração (Integrações > AnyMarket) mostrava os códigos gravados. Agora mostra
"código - nome" nas tabelas de preços, características, transação, série e plano do Full, tipo de recebimento, forma de
pagamento, setor, tipo de pedido, vendedor padrão, transportadora padrão, setores de estoque e vendedores por
marketplace, e o texto da tela nas listas (quem processa, cálculo do estoque, pedidos pagos como, data do pedido, código
do produto, tipo de anúncio). Os nomes são lidos uma vez, depois de gravar, para o "antes" e o "depois": nome trocado em
outra tela não aparece como alteração. Código sem cadastro fica só com o número. Os registros antigos do log ficam como estão.
