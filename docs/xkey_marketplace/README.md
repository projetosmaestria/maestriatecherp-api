# Xkey Marketplace (hub Plug4Market) no SAX Web

No código e no banco: `plug4market`. Para o usuário: sempre **Xkey Marketplace**. Molde: Magento 2
(`docs/integracao_magento2/`).

## Situação (19/12/2026)

| Etapa | O que é | Situação |
|---|---|---|
| 0 | Revisão e script do banco | Pronto (`scripts_banco/script_integracao_plug4market.sql` + `versao_sax/`); aplicado só no demo |
| 1 | Cliente HTTP, autenticação, simulador, testar conexão | Pronto |
| 2 | Tela de configuração (`param/integracoes/xkey-marketplace`), Loja de integrações, dados do demo | Pronto |
| 3 | Fila web: estoque, preço, confirmação, nota (com a etiqueta), rastreio e entrega | Na master (enviado em 29/11/2026, `tarefa/xkey-marketplace`) |
| 4 | Importação de pedidos + tela de pedidos | Na master (enviado em 29/11/2026, `tarefa/xkey-marketplace`) |
| 5 | Fulfillment | Depois |
| 6a | Mais ações > Xkey Marketplace nos cadastros: anúncios e canais por empresa (produto, grade, padronizado), fotos marcadas, categorias do grupo e do subgrupo, códigos das características; "Enviar agora" | Enviado (19/12/2026, `tarefa/xkey-marketplace-catalogo`) |
| 6b | Envio do catálogo pela web (produto, anúncio do Mercado Livre, fotos por URL, padronizado) | Enviado (19/12/2026, mesmo ramo) |
| 6c | "Buscar canais" por SKU (no anúncio) e em massa (tela da integração) | Enviado (19/12/2026, mesmo ramo) |
| 8 | Desktop pula as empresas `PROCESSADO_POR = 'WEB'` | No develop do newsax; falta compilar e testar |

**Piloto: base `rem`** — nada foi alterado nela; aplicar o script e configurar só quando o piloto for marcado.

## Levantamento (desktop)

Fonte: `newsax/Forms And Units/_Shared/integracoes/Plug4Market/` (ISO-8859-1).

- `uIntegracaoPlug4Market.pas`: autenticação (`atualizarToken`), pedidos (`getListaPedidosOrcamentos`/`sincronizarPedidos`),
  envio de estoque, preço, nota, rastreio, entrega, anúncios e fotos (FTP). Serviço do Windows:
  `ServiceIntegracao/uPrincipal.pas` (~6 min).
- `uParametroIntegracaoPlug4Market.pas` + `uFrmParametroPlug4Market.pas/.dfm`: parâmetros por empresa, abas Dados, Estoques,
  Pedidos, Vendedores, FTP, Canais de venda e Faturamento – Pedidos. `uCanaisVendasPlug4Market.pas`: cadastro de canais (489).

### Autenticação

1. `POST /auth/login { login, password }` → `accessToken` do usuário;
2. `GET /stores/<CNPJ da empresa>/software-houses/<CNPJ da Xkey>/token?notEncoded=true` (Bearer do passo 1) →
   `{ accessToken, refreshToken }` da loja;
3. renovação: `POST /auth/refresh { refreshToken }` (ou `POST /auth` com o Bearer). Validade: agora + 23 h.

No desktop o ramo do login está **desligado** (`if false`): ele só renova pelo refresh token gravado em
`integracao_plug4market.REFRESH_TOKEN`. Limite da Plug4Market: 100 requisições por minuto por loja (o desktop dorme até
virar o minuto). Às vezes a API devolve 200 com `{ "status": 429 }` no corpo (o desktop ignora esses pedidos).
URL de produção: `https://api.plug4market.com.br` (configurável). O CNPJ da Xkey como software house está no `.pas` e em
`services/integracao/plug4market/cliente_http.js` (troca por `PLUG4MARKET_CNPJ_SOFTWARE_HOUSE`).

### Endpoints usados pelo desktop

| Uso | Chamada |
|---|---|
| Pedidos | `GET /orders?status=CREATED|APPROVED|INVOICED|SHIPPED|COMPLETED|CANCELED&_page=N[&integratedStore=&updatedStartDate=&updatedEndDate=]` (lista `data`, para quando vem vazia) e `GET /orders/{id}` |
| Confirmar importação | `POST /orders/{id}/confirm { orderIdStore }` |
| Nota | `POST /orders/{id}/invoice { nfeSerialNumber, nfeNumber, nfeAccessKey, xml, nfeDate }` |
| Rastreio / entrega | `POST /orders/{id}/shipment { trackingNumber, shippingCarrier, trackingUrl }`, `POST /orders/{id}/delivered { deliveredAt }` |
| Estoque / preço | `PUT /products/{sku} { productId, [sku], stock, crossDockingDays }` / `{ productId, price, salePrice, saleDateStart, saleDateEnd, salesChannels }` |
| Etiqueta, atributos, categorias, anúncios | `GET /orders/{id}/label`, `GET /attributes?type=`, `GET /custom-categories`, `POST/PUT /products/.../announcements` |

Status do pedido: `CREATED` (orçamento), `APPROVED` (pedido), `INVOICED`, `SHIPPED`, `COMPLETED`, `CANCELED`.
Vendedores (`vendedores_sax_plug4market`): o `PLUG4MARKET_ID` é o **canal de venda** (`saleChannel`) do pedido → vendedor,
tipo de recebimento e forma de pagamento.

### Banco (tabelas do desktop)

`principal.integracao_plug4market` (uma por empresa, ~60 colunas: URL, TOKEN/REFRESH_TOKEN/VALIDADE_TOKEN, USUARIO/SENHA em
texto puro, opções de estoque, pedidos, FTP, Estoca, fulfillment...), `integracao_plug4market_canais`,
`integracao_plug4market_setor_est`, `canais_vendas_plug4market`, `vendedores_sax_plug4market`, `faturamento_pedido_plug4market`,
`etiqueta_nf_plug4market`; `publico.produto|padronizado|grade_plug4market_{filial,anuncio,canais}`,
`fornecedor_plug4market_estados`; `cad_orca.PLUG4MARKET/PLUG4MARKET_ID/CANAL_VENDA_PLUG4MARKET_ID`; fila
`principal.pendencias_integracao` (API `PLUG4MARKET`). Produção: 17 empresas em 14 bases do servidor 241 (chavencomga,
rsconnect, alm, rem, dp...) — **com acessos reais: nunca rodar rotina nem chamar a API real a partir delas**.

Problemas achados (tratados pelo script da etapa 0): `cad_orca.PLUG4MARKET_ID` sem índice; `*_plug4market_filial` sem
índice nem unicidade; `produto_plug4market_anuncio` sem índice (empresa, SKU); `integracao_plug4market` sem unicidade por
empresa; índice "UNQ" de `integracao_plug4market_setor_est` não único; `vendedores_sax_plug4market` sem índice; órfãos de
produto em algumas bases; SKU e pedido repetidos em algumas bases (relatório); credenciais em texto puro.

## Decisões aprovadas (28/11/2026) e as tomadas na implementação

Aprovadas: nome "Xkey Marketplace"; `PROCESSADO_POR` por empresa (DESKTOP padrão / WEB), nunca os dois; credenciais cifradas
(a senha nunca volta para a tela); fotos por URL pública da API (opção já gravada, envio na etapa 6); permissões
1014.01/.03/.06 na configuração, 489 nos canais, 433.74/.75/.76 nas etapas 3–4 (sem código novo); Loja de integrações com
`plug4market` refeita; piloto rem.

Tomadas na implementação (para revisão):

1. **Cifra**: AES-256-GCM (`services/marketplace/mercado_livre/cripto.js`, o mesmo do Magento 2), chave
   `PLUG4MARKET_CHAVE_CRIPTOGRAFIA` (ou `MARKETPLACE_CHAVE_CRIPTOGRAFIA`), contexto `PLUG4MARKET:<empresa>` e
   `PLUG4MARKET_TOKEN:<empresa>` (valor copiado para outra empresa não abre).
2. **Colunas novas**: `CREDENCIAIS_WEB` (usuário e senha), `TOKEN_WEB` + `VALIDADE_TOKEN_WEB` (token da loja obtido pela web,
   cifrado — permite várias instâncias da API e mostra a situação do token), `FOTOS_ORIGEM` (URL/FTP, NULL = FTP),
   `DATA_ALTERACAO_WEB`. A web **nunca grava** `USUARIO`/`SENHA` do desktop; sem credenciais da web, lê as do desktop.
3. **Token do desktop**: só é usado (refresh) com a empresa processada pela web. Com o desktop processando, a web (teste de
   conexão) só faz login e não grava nada — não consome o refresh token do desktop.
4. **Volta para o desktop** (WEB → DESKTOP): como o desktop só renova pelo refresh token dele, a API copia o token mais novo da
   web para `TOKEN/REFRESH_TOKEN/VALIDADE_TOKEN` (as colunas do desktop, em texto puro como hoje), para o desktop seguir sem
   novo acesso.
5. **Trava de produção**: `PLUG4MARKET_LIBERADO=S` libera chamadas para fora da máquina; sem ela, só localhost (simulador).
   Rotinas agendadas só com `PLUG4MARKET_AGENDADO=S` e nunca com `SAX_SEM_CRON` (nenhuma tarefa nesta versão).
6. **Limite**: janela deslizante de 60 s por loja (CNPJ), 100 chamadas; 429 (status ou corpo) espera o `Retry-After` (sem ele,
   60 s) e repete; 401 renova (refresh, depois login) e repete uma vez; 5xx/rede só repete GET.
7. **Estrutura variável**: a leitura usa `SELECT *` e a gravação só as colunas que existem na base (information_schema, cache
   de 5 min); códigos vazios gravam 0 (como o desktop).
8. **Fórmula do estoque**: a tela marca as mesmas 10 parcelas do desktop e a API monta o texto igual
   (`+funEstoqueGeral-funProdVenda...`); fórmula com função desconhecida → 422.
9. **Canais de venda (489)**: cadastro na própria tela (novo/alterar/excluir gravados na hora, com auditoria; exclusão em uso
   → 409 com os usos); "usar nesta empresa" grava com o Salvar. "Buscar canais" no marketplace fica para a etapa 6.
10. **Integração automática** (`INTEGRACAO_AUTOMATICA`): a rotina da web (etapas 3–4) só vai processar empresas WEB com ela ligada.
11. **Estoca**: só as opções existentes (decisão "só a chamada existente").

## Etapa 5 (19/12/2026): pedidos fulfillment e faturamento automático

Decisões aprovadas em 19/12/2026 (Estoca: não se aplica ao SAX Web). Fonte no desktop: `uIntegracaoPlug4Market.pas`
(leitura dos faturados ~l. 1040–1180, fulfillment ~l. 1340–1530, faturamento depois de salvar ~l. 5990–6260),
`uFaturamentoPedidoPlug4Market.CreateCanalVenda`, `uAvisoPedidoFulfillment` e `uAvisoNotaFiscalFulfillment`.

| # | Decisão | Onde |
|---|---|---|
| 1 | Com "Importar os pedidos fulfillment já faturados pelo canal" (`SINCRONIZAR_FULFILLMENT`), lê também `INVOICED`, `SHIPPED` e `COMPLETED` com `integratedStore=False` (como o desktop: todos os já faturados no marketplace). O pedido novo entra aprovado (AI) e é faturado em seguida; fulfillment (OrderType 1) marca `MAGALU_FULFILLMENT`/`B2W_FULFILLMENT`/`MERCADOLIVRE_FULFILLMENT` (canais 4/6/7) e leva o "Status do pedido fulfillment". O fulfillment do Mercado Livre antes de faturado continua descartado e volta quando chega faturado. Nota do marketplace: `invoices[0]` (chave, número, data, XML) | `pedidos.js` (`leituras`, `situacaoNova`, `montar`, `processarPedido`), `faturamento.js` (`notaDoMarketplace`) |
| 2 | Faturamento automático pelo "Faturamento por canal" também nos pedidos comuns: todo pedido gravado como aprovado (inclusive o APPROVED e o orçamento aprovado depois) procura a linha do canal com `FULFILLMENT` 'N'; o OrderType 1 com a opção do fulfillment, a linha 'S' | `pedidos.js` (`faturarDepois`), `faturamento.js` (`regraDoCanal`) |
| 3 | Fatura pelo serviço único `services/vendas/faturar_pedido` em modo integração (`opcoes.integracao`, só pelo código): aceita o pedido fulfillment, sem bloqueio de venda nem transações liberadas ao vendedor (usuário do sistema), número da nota do marketplace só em "Faturar e receber" (`numero_nf_externo`; "Somente faturar" e "Faturar e transmitir" usam o número da própria série, decisão de 19/12/2026); antes, separação completa (`SIT_SEPAR` 'I', `QTDE_SEPARADA` = saldo) e a empresa da linha no pedido | `gravacao.js` (`conferirSituacao`, `faturar`), `faturamento.js` (`prepararPedido`, `faturarPedido`) |
| 4 | "Faturar e receber a NF-e": a nota recebe chave, protocolo, ambiente e data de emissão do XML do marketplace e fica autorizada (`SITUACAO_NFE` 'A'), com o XML em `xml_fatur` (o desktop consultava a SEFAZ com o certificado). Sem o XML: só a chave e o aviso "XML pendente". A nota que veio do marketplace não volta para ele (`RETORNO_NOTA_ID`) | `faturamento.js` (`receberNota`) |
| 5 | "Faturar e transmitir a NF-e": o mesmo caminho do Gerenciador de faturamentos (SysNF quando a empresa usa, senão o serviço do desktop). Falha: a nota fica gravada, com aviso | `faturamento.js` (`transmitirNota`) |
| 6 | Empresa do pedido e da nota: a do CNPJ emitente do XML (`emit/CNPJ`), quando achada em `empresas`. Opção nova na tela, "Empresa do CNPJ" (`BUSCAR_CNPJ_EMPRESA`, coluna do desktop; o script cria onde falta): a linha só vale para a empresa do CNPJ emitente. Com mais de uma linha, a da empresa do CNPJ e depois a da empresa do pedido | `faturamento.js` (`empresaDoCnpj`, `regraDoCanal`), `controllers/integracao/plug4market.js`, `scripts_banco/script_integracao_plug4market.sql` seção 10 |
| 7 | Aviso de falha em três lugares: `aviso_pedido_fulfillment` / `aviso_nota_fiscal_fulfillment` (API 'PLUG4MARKET', os do desktop), pendência na linha do pedido e, com "Avisar o faturamento dos pedidos fulfillment", o sino de quem tem a 433.75 (e supervisores) com a empresa liberada | `faturamento.js` (`avisar`, `destinatarios`) |
| 8 | Falha no faturamento não desfaz o pedido importado: fica a pendência "Faturamento não feito ..."; "Reprocessar" fatura de novo | `pedidos.js` (`faturamentoPendente`, `faturarExistente`) |
| 9 | Pedido que o SAX já tem (EA/AI) e chega faturado: o orçamento vira pedido e é faturado pela linha do canal; sem linha, fica aprovado com aviso (o desktop o marcava FI sem nota) | `pedidos.js` (`faturarExistente`) |
| 10 | O estoque segue a transação escolhida na linha (para fulfillment, use uma transação que não movimenta o estoque: quem entregou foi o marketplace) | wiki |
| 11 | Comissão marketplace (feita depois, em 19/12/2026, no mesmo ramo; ver abaixo) | `pedidos.js` (`comissaoDepois`), `services/vendas/gestao_comissao_marketplace/recalculo.js` (`recalcularPedido`) |
| 12 | Ramo `tarefa/xkey-marketplace-fulfillment`; desktop sem alteração | — |

Também nesta etapa:

- Linha que existe mas vale só para a empresa do CNPJ emitente: o aviso diz o motivo (sem o XML da nota, CNPJ que não é de
  empresa do SAX ou nota de outra empresa), e o "Reprocessar" também reconhece essa pendência.
- Correção no retorno ao marketplace (etapa 4): a varredura e a leitura da nota só consideram nota de venda (`cad_nf.CLI_FOR`
  'C'). Na nota de entrada, `PEDIDO` é o pedido de compra, que pode ter o mesmo código de um pedido do marketplace e era enviado
  a ele como se fosse a nota da venda.
- Demo: o simulador numera as notas a partir de 880000 (a série 1 do demo já tem 5001+), a transação do fulfillment é uma que
  aceita pessoa física (o comprador do marketplace) e a limpeza do gerador apaga as notas de venda do faturamento automático.

Comissão marketplace (decisão 11, aprovada em 19/12/2026; desktop: `TComissaoMarketplaceUtils.calcularComissao` em
`uIntegracaoPlug4Market.pas` ~l. 6060):

- Calculada quando o pedido entra aprovado (AI) na importação, antes do faturamento, e quando o orçamento vira pedido
  (APPROVED ou já faturado). Orçamento (EA) não tem comissão.
- Pelo mesmo cálculo do Gerenciador de comissões marketplace (`recalcularPedido`): troca só os lançamentos da regra
  (`TIPO_LANCAMENTO_ID` 0), numa transação; comissão já conciliada não é mexida; mesma assinatura, nada muda (o desktop
  gravava de novo e podia repetir lançamentos).
- Cancelamento pelo marketplace de um pedido aprovado: recalcula (as regras sem "Considerar cancelamento" saem).
- Falha não impede a importação nem o faturamento: vira uma linha na mensagem do pedido (não pendência) e o recálculo do
  Gerenciador corrige. Base sem as tabelas da comissão ou sem regra: segue em silêncio.
- Linha no log do desktop ("PEDIDO n: COMISSAO MARKETPLACE CALCULADA NA IMPORTACAO ... R$ v EM n LANCAMENTO(S)").
- Sem permissão nova (a 696 continua valendo para o Gerenciador) e sem mudança no front.
- Demo: o gerador cria duas regras ("Xkey Marketplace (demo): ..."; produtos 12% com coparticipação 50% e frete por conta do
  canal 50%). Testes: `test/vendas/comissao_marketplace_pedido.test.js` e o bloco "Comissão marketplace do pedido" de
  `test/geral/plug4market_fulfillment.test.js`.

Simulador: os pedidos faturados, enviados e entregues trazem `invoices[0]` com XML fictício de NF-e autorizada (chave com
dígito verificador, CNPJ fictício da empresa 1 do demo, protocolo, homologação) e `OrderType` (1 = fulfillment);
`POST /_simulador/pedido` aceita `saleChannel`, `OrderType`, `cnpjEmitente` e `invoices: []`; com o `id` de um pedido que já
existe, atualiza esse pedido (ex.: `{"id":"P4M-1003","status":"CANCELED","integratedStore":true}` para testar o cancelamento).
Testes: `test/geral/plug4market_fulfillment.test.js` (nota, leituras, linha do canal, modo integração, receber, transmitir,
avisos, pedido existente que chega faturado, "Reprocessar" e o fulfillment do Mercado Livre).

## API (etapas 1 e 2)

- `services/integracao/plug4market/`: `cliente_http.js`, `configuracao.js`, `conexao.js` (testar), `log.js`
  (`xlog.log_plug4market`, 30 dias, sem token/senha/dados pessoais), `cron.js`.
- `controllers/integracao/plug4market.js` + `routes/integracao/plug4market.js` (`/integracao/plug4market`):
  `GET/PUT /empresa/:id` (1014.01/1014.03, 422 com a lista, auditoria sem a senha), `GET /empresa/:id/opcoes`,
  `GET /empresa/:id/log`, `POST /testar` (1014.06), `GET/POST/PUT/DELETE /canais` (489).
- Loja de integrações: `plug4market` refeita (`tela: param/integracoes/xkey-marketplace`, ícone `fa-store`, 1014.01).

## Simulador e demo

- `demo/plug4market_simulado.js` (porta 3093, subido pelo `demo/subir.sh`): login, token da loja, refresh, `/auth`, pedidos
  (16 fictícios em todos os status), confirm/invoice/shipment/delivered, `GET/PUT /products/{sku}`, limite de 100/min e
  controles (`/_simulador/config { falhar429, corpo429, falhar500, demorarMs, expirarTokens, limitePorMinuto }`).
  Acesso fictício: `USUARIO`/`SENHA` exportados pelo módulo; lojas = CNPJs das empresas 1 e 2 do demo.
- `demo/dados/xkey_marketplace.js` (em `demo/gerar_dados.js`): 5 canais (um inativo), empresa 1 ligada e processada pela web
  (gravada em duas vezes, conexão testada), empresa 2 como o desktop deixa. Sozinho:
  `DEMO_API=http://localhost:3030 node demo/dados/xkey_marketplace.js --limpar`.
- Chave fictícia do demo: `PLUG4MARKET_CHAVE_DEMO` no `subir.sh` (nunca em servidor real).

## Testes

`npx jest test/geral/plug4market_cliente.test.js test/geral/plug4market_controller.test.js` (sem banco; o cliente usa o
simulador em porta aleatória): login/token/cache, refresh, 401→renova, refresh recusado→login, desktop não perde o token,
429 no status e no corpo, 5xx, mensagens, trava de produção, limite por minuto, cifra, fórmula, segredos fora da tela,
permissões 403, 404, 422, gravação só das colunas existentes, volta ao desktop, canais 409.

## Etapas 3 e 4 (29/11/2026)

- **Rodada** (`services/integracao/plug4market/fila.js` `rodada`, cron a cada 3 min com `PLUG4MARKET_AGENDADO=S`, ou
  "Sincronizar agora" na tela, 433.74): 1) importa os pedidos (`pedidos.js`) — **antes** do estoque, sem a regra dos 5 minutos
  do desktop; 2) varredura do retorno (`retorno.js varrer`: confirmação, nota autorizada, rastreio e entrega dos pedidos
  importados pela web ainda não avisados); 3) fila `pendencias_integracao` (API PLUG4MARKET, prioridades do desktop).
- **Fila**: ESTOQUE_PRODUTO/ESTOQUE_PADRONIZADO (`estoque.js`: setores da integração × FATOR_QTDE, tipo de saldo do anúncio,
  `getEstoqueReal`), PRECO_PRODUTO (`precos.js`: só `services/precos`, promoção com validade, canais sem o Mercado Livre),
  STATUS_PEDIDO (confirm), NOTA_FISCAL (só autorizada + etiqueta), RASTREIO_TRANSPORTADORA (shipment), ..._ENTREGUE
  (delivered). Catálogo (produto, anúncio, fotos, padronizado) continua no desktop (etapa 6). 5 tentativas (5, 15, 60,
  240 min); ao esgotar, sino para quem tem 433.74 e a empresa liberada + supervisores. "Aguardar" não gasta tentativa.
- **Etiqueta** (pedido aprovado em 29/11/2026): nos canais com etiqueta (1, 2, 4, 5, 6, 7, 26, 36, como
  `TPedido.getImprimeEtiquetaPlug4Market`) e com "imprimir" ou "recuperar a etiqueta ao faturar", depois do invoice a web
  faz `GET /orders/{id}/label` e grava o PDF em **`${DB_PREFIX}_principal.etiqueta_nf_plug4market`** (`NOTA_FISCAL_ID` =
  `cad_nf.CODIGO`, `ETIQUETA` mediumblob com o PDF inteiro; uma linha por nota) — a mesma linha que o `getEtiqueta` do
  desktop grava e que o EtiqFatur/rastreamento imprimem. PDF com "Erro ao gerar"/"Tente novamente" não é gravado: a
  pendência espera (sem reenviar a nota, `CONTEUDO_JSON.nota_enviada`) e tenta de novo até 8 vezes; depois, pendência
  para o usuário.
- **Pedidos** (`pedidos.js`, tabela nova `principal.pedido_plug4market`): CREATED/APPROVED/CANCELED conforme as opções; cliente
  pelo CPF/CNPJ (ou e-mail), endereço atualizado como o desktop; itens pelo SKU (`produto_plug4market_anuncio`; padronizado e
  kit); SKU inexistente ou repetido no cadastro → erro claro (não grava); pedido que o SAX já tem → "já importado
  anteriormente" (não duplica); repetido na leitura conta uma vez; confirmação e estoque dos itens na fila.
- **Tela** `param/integracoes/xkey-marketplace/pedidos` (padrão de listagem completo) e fila + "Sincronizar agora" na
  configuração. Rotas: `/integracao/plug4market/pedidos*`, `/empresa/:id/pedidos/sincronizar`, `/empresa/:id/fila*`,
  `/empresa/:id/sincronizar`.
- **Diferenças do desktop aprovadas pelo usuário (29/11/2026)**: 1) canal sem vendedor ligado usa o vendedor padrão, com
  aviso no pedido (o desktop recusava); 2) canal do anúncio sem tabela de preço usa a tabela do anúncio (o desktop mandava
  preço 0); 3) anúncio sem SKU é pulado (o desktop chamava `PUT /products/0`); 4) cancelados sem data gravada voltam 30 dias
  na primeira leitura; 5) "Sincronizar agora" só lê os pedidos se o usuário também tiver a 433.75; 6) data de entrega vazia
  espera, sem gastar tentativa, em vez de mandar uma data inválida.
- Testes: `test/geral/plug4market_fila.test.js` e `plug4market_pedidos.test.js`.

## Etapa 6a (19/12/2026)

Decisões aprovadas em 19/12/2026 (todas as recomendações): entregas 6a (vínculos), 6b (envio pela web) e 6c (buscar canais);
permissões sem código novo (consultar 1014.01/315.01, gravar 1014.03/315.03/433.74, enviar 433.74 — descrição da 433.74
ampliada); anúncios atualizados pelo ID e canais pela diferença (o desktop apagava e recriava); SKU repetido na empresa = 422
(mesmo tipo; produto × padronizado entre si); fotos marcadas na própria janela (a grade não envia fotos, como no desktop);
padronizado continua como produto simples (6b: com `productId` no anúncio do Mercado Livre); anúncio inativo é pulado sem
parar os demais (6b); grupo/subgrupo sem a flag "Ativo" (o envio nunca a leu; o valor gravado fica), árvore só com o último
nível e a categoria principal na mesma janela; "Atualizar categorias" troca o cache da empresa; característica com o campo da
variação e os códigos por empresa (código apagado sai; só a empresa enviada é trocada); colunas e filtro "Anúncio"/"SKU" em
Produtos só com a integração ativa; desktop sem mudança.

- Levantamento do desktop: `TFrmProdutoFilialPlug4Market` (+ `...Canais`), `TFrmGrupoFilialPlug4Market`,
  `TFrmCaracteristicaFilialPlug4Market` e `TFrmPesquisaAtributosPlug4Market` (pasta `_Shared/integracoes/Plug4Market/`);
  nenhuma delas conferia permissão.
- Banco: `scripts_banco/script_plug4market_catalogo.sql` (SKU de 100 na grade e no padronizado; sai a chave estrangeira que
  ligava o anúncio da grade e do padronizado a `cad_prod`; órfãos → NULL; chaves únicas em canais, grupo/subgrupo por empresa
  e códigos das características, com os repetidos apagados; índice e limpeza do cache de categorias).
- API: `services/integracao/plug4market/{anuncios,categorias,caracteristicas}.js` e `controllers/integracao/plug4market_catalogo.js`
  (rotas `/integracao/plug4market/catalogo/:tipo/:id`, `/categorias/:tipo/:id`, `/caracteristica/:id`,
  `/empresa/:id/categorias-loja` e `/empresa/:id/atributos`). Chamadas à loja (categorias e atributos) com o cliente da
  empresa: na empresa do desktop só login, sem gravar token. "Enviar agora" põe PRODUTO/ANUNCIO/FOTO (ou PADRONIZADO/...) na
  fila (desde a 6b, também nas empresas da web, que enviam na hora).
- Produtos: coluna e filtro avançado "Anunciado na Xkey Marketplace" (anúncio com integrar marcado) e "SKU na Xkey
  Marketplace" (os SKUs do produto em qualquer empresa), marcados `xkeymarketplace: true` em `controllers/compra/produto_filtros.js`
  e escondidos por `permissaoDosCampos` quando nenhuma empresa liberada ao usuário tem a integração ligada.
- Front: `public/dist/js/helpers/xkeymarketplace_catalogo.js` (Mais ações > Xkey Marketplace em Produtos, Grades,
  Padronizados, Serviços padronizados, Grupos, Subgrupos e Características de grade).
- Simulador: `GET /custom-categories`, `/custom-categories/:id` e `/attributes?type=N`.
- Testes: `test/geral/plug4market_catalogo.test.js` e `test/geral/produto_filtros_xkey.test.js`.

## Etapa 6b (19/12/2026)

O catálogo das empresas com `PROCESSADO_POR = 'WEB'` passa a ser enviado pela web, pela mesma fila (`fila.js`, objetos
PRODUTO, ANUNCIO_PRODUTO, FOTO_PRODUTO, PADRONIZADO, ANUNCIO_PADRONIZADO, FOTO_PADRONIZADO em `OBJETOS_WEB`), em
`services/integracao/plug4market/catalogo_envio.js` — levantamento de `integrarProduto`, `integrarAnuncioProduto`,
`integrarFotoProduto`, `integrarPadronizado`, `integrarAnuncioPadronizado` e `integrarFotoPadronizado`
(`uIntegracaoPlug4Market.pas`).

- Cadastro: `POST /products` (anúncio sem SKU: SKU gerado pela regra "SKU do produto", padronizado com "p", sufixo A, B...
  quando outro anúncio de produto ou padronizado da empresa já o usa; gravado no anúncio) ou `PUT /products/{sku}` com o
  cadastro completo (nome, categoria principal do subgrupo/grupo + personalizadas da empresa, marca, descrição pelo campo da
  integração, peso × fator, medidas pelas características, garantia, EAN de 13 dígitos, origem, NCM, estoque pela regra do
  envio de estoque, canais menos o Mercado Livre, preço e promoção com "Integrar preço"; padronizado pelo valor total).
  Produto de grade: `productId` = SKU da grade (anúncio ativo da grade na empresa ou a regra) e variação pelos códigos da
  característica de grade na empresa (cor, tamanho, voltagem, sabor, gênero; metafields Altura/Largura/Comprimento + Campo extra).
  Registro ligado à empresa (linha `*_plug4market_filial`) sem anúncio: o anúncio é criado com o SKU gerado (como o desktop).
- Anúncio do Mercado Livre (canal 7): `POST /products/announcements` e o id devolvido em `mercadoLivreAds` (CLASSICO =
  gold_special, PREMIUM = gold_pro) gravado no canal; com o id, `PUT /products/{sku}/announcements`. Anúncio sem SKU espera o
  cadastro (aguardar, sem gastar tentativa).
- Fotos: só por URL — `API_URL_PUBLICA` + `/cnpj/<cnpj>` + `/produto/foto/arquivo/<código>` ou
  `/padronizado_cadastro/foto/<código>` (rotas públicas, sem login), as marcadas, na ordem; com "Fotos dos produtos" em FTP
  a pendência para com o aviso (erro definitivo), assim como sem `API_URL_PUBLICA`.
- Diferenças conscientes: anúncio inativo pulado sem parar os demais; SKU informado na web que a loja não tem (PUT 404) é
  criado por POST; sem preço na tabela (com "Integrar preço") é erro em vez de enviar 0; canal sem tabela usa a do anúncio.
- "Enviar agora" (`POST /integracao/plug4market/catalogo/:tipo/:id/enviar`): põe na fila de todas as empresas com anúncio
  ativo; nas da web envia na hora até 30 pendências (`envio` na resposta, com o resultado de cada uma) e o resto fica para a
  rodada da fila / "Sincronizar agora". A situação "catalogo" da fila passa a valer só para objeto que a web não conhece.
- Simulador: `POST /products`, `PUT /products/:sku` com cadastro e `images`, `POST /products/announcements` e
  `PUT /products/:sku/announcements` (mercadoLivreAds).
- Testes: `test/geral/plug4market_catalogo_envio.test.js` (+ ajustes em `plug4market_fila` e `plug4market_catalogo`).

## Etapa 6c (19/12/2026)

"Buscar canais" pelo SKU (`services/integracao/plug4market/canais_busca.js`), levantado de
`TFrmProdutoFilialCanaisPlug4Market.btnAnunciosCanaisClick` e `TFrmParametroPlug4Market.sbAtualizarCanaisVendasProdutosClick`:
`GET /products/{sku}` → `salesChannels` (códigos) e `mercadoLivreAds`.

- Canal da loja (menos o 7) vira o canal de venda ativo de mesmo código (`canais_vendas_plug4market.CANAL_VENDA_ID`, o de
  menor ID), se o anúncio ainda não tem canal com esse código. Cada anúncio do Mercado Livre que não está em nenhum canal
  preenche o primeiro canal do Mercado Livre sem código com o mesmo tipo de listagem (gold_special = CLASSICO, gold_pro =
  PREMIUM) ou inclui o canal ativo do Mercado Livre desse tipo com o código. Só acrescenta; nada é tirado.
- Por anúncio: botão "Buscar canais na loja" no cartão do anúncio (Mais ações > Xkey Marketplace) →
  `POST /integracao/plug4market/catalogo/:tipo/:id/canais/buscar` `{ empresa_id, sku, canais }` devolve os canais sem gravar,
  com a tabela padrão da integração nos incluídos; a tela mostra e o usuário salva (como o desktop). 404 se a loja não tem o SKU.
- Em massa: bloco "Buscar os canais dos anúncios na loja" na seção Canais de venda da tela da integração →
  `POST /integracao/plug4market/empresa/:id/canais/buscar` `{ tabela_preco_id (obrigatória), canal_id? }`: anúncios de produto
  e de padronizado da empresa com SKU, gravando direto, com o log de alteração de cada registro alterado. Até 20 anúncios
  responde com o resultado; acima disso, 202 e segue em segundo plano com a notificação no sino (link para a tela da
  integração); 409 se já estiver rodando para a empresa.
- Permissão: 1014.03, 315.03 ou 433.74 (gravar). Vale também para empresa processada pelo SAX desktop (só leitura na loja,
  login sem gravar token).
- Diferenças conscientes: código de canal sem canal de venda ativo no SAX vira aviso (o desktop gravava canal 0); não repete
  canal de mesmo código; anúncio do Mercado Livre cujo canal já está no anúncio com outro código vira aviso; em massa inclui
  os padronizados (o desktop só os produtos); sem tabela escolhida no por anúncio, vale a do canal.
- Simulador: `POST /_simulador/produto { sku, salesChannels, mercadoLivreAds... }`; o GET devolve `salesChannels` em números.
- Testes: `test/geral/plug4market_canais_busca.test.js`.

## Pendências

- Etapas 3/4, fora desta entrega: IPI "por dentro" com "Calcular o IPI no pedido" (hoje só aviso), "Separar os produtos
  automaticamente", impressão da etiqueta na web (só busca e grava).
- Etapa 8: no develop do desktop (newsax; pula empresas `PROCESSADO_POR = 'WEB'`, coluna ausente vale DESKTOP); falta compilar e testar. Script do banco gravado na versao_script_sax como 4.3.6.0 (29/11/2026).
- Etapa 6 (6a–6c): merge dos PRs api #157, saxweb3.0 #146 e saxweb-ia #45.
- Piloto na base `rem`: aplicar o script e configurar a empresa quando o piloto for marcado.
- Medição no 241 dos vínculos das tabelas de anúncios (falta um acesso ao banco que funcione).

Feitos: post da wiki `saxweb-integracao-xkey-marketplace` (id 7981, revisado a cada etapa até a 6c) e o artefato de
refatoração (Parâmetros > Xkey Marketplace e as ações dos cadastros).
