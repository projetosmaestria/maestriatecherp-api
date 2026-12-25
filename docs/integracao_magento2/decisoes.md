# Integração Magento 2 — respostas e decisões (19/11/2026)

Levantamento: `levantamento.md`.

## Respostas do usuário
1. Cliente que usa hoje: **Jhon Roger** — base `rem_` no 192.168.100.241 (só leitura: SELECT pontual, um banco por
   consulta; nunca subir a API contra ela). Não há mais clientes no Magento 1.
2. Versão: **Adobe Commerce / Magento Open Source (community)**. Autenticação: token de integração como Bearer (exige
   `oauth/consumer/enable_integration_as_bearer` ligado a partir da 2.4.4) com OAuth 1.0a como alternativa.
3. Normalmente **1 site (website) por empresa**.
4. O **catálogo é sincronizado a partir do SAX** (o SAX é a fonte; a loja não altera produto no SAX).
5. Pedido **pago** entra como **pedido aprovado**; pedido **pendente de pagamento** entra como **orçamento**.
6. Etapa 1 autorizada em 19/11/2026: banco, cliente HTTP, simulador no demo e parâmetros.

## Item 7 — meios de pagamento → parcelas (aprovado em 19/11/2026)
- De-para por empresa na configuração da integração: **código do método de pagamento do Magento**
  (`payment.method`, ex.: `checkmo`, `pagarme_creditcard`, `mercadopago_custom`, `pix`) → **tipo de recebimento do SAX**
  (tip_rece) e, opcionalmente, **forma de pagamento/condição**.
- Parcelas: usar o número de parcelas que a loja informa (`payment.additional_information` / `extension_attributes`,
  ex.: `installments`), com o valor total do pedido dividido igualmente e o vencimento pela regra do tipo de
  recebimento (prazo do cartão, à vista para PIX/boleto pago). Sem informação de parcelas → 1 parcela.
- Juros cobrados pela loja (diferença entre total pago e total dos itens + frete) vão como acréscimo; desconto da
  loja como desconto do pedido.
- Método sem de-para: o pedido é importado com o **tipo de recebimento padrão da integração** e fica marcado como
  pendência "Método de pagamento sem de-para" para o usuário ajustar (não perde o pedido).
- Conferir na base `rem_` quais métodos e quantas parcelas aparecem nos pedidos já importados pelo desktop antes de
  fechar a lista padrão.

Aprovação de 19/11/2026: implementar as sugestões acima. A montagem das parcelas é um serviço próprio do módulo
(`services/integracao/magento2/pagamento.js`), testado com o simulador, usado depois pela importação de pedidos (etapa 2).

## Etapa 2 — decisões de 19/11/2026 (recomendadas, aprovadas)
1. Padrões dos pedidos mantidos: vendedor padrão, setor dos pedidos, transportadora padrão, frete CIF, CPF pelo
   atributo `cpf`, bundle de preço fixo dividido pelos itens, total do SAX diferente do da loja → parcelas pelo SAX com
   aviso.
2. Intermediador do marketplace não é exigido para a loja própria.
3. Separação automática do desktop (`SEPARAR_PRODUTOS_PEDIDO`) fica para depois.
4. Desconto máximo e regras de venda (contato obrigatório etc.) não se aplicam ao pedido da loja.
5. Cliente cadastrado antes de o pedido falhar continua cadastrado, como no desktop.
6. Commit e envio das etapas 1 e 2, com o script gravado na versao_script_sax.

## Etapas 3, 4 e 5 — regras adotadas (20/11/2026, a confirmar com o usuário onde marcado ⚠)
Implementação: `services/integracao/magento2/` (`fila.js`, `estoque.js`, `precos.js`, `retorno.js`), rotas
`/integracao/magento2/empresa/:id/fila*`, gancho em `services/precos/extensoes.js` e no cancelamento de
`controllers/vendas/pedido_venda.js`; script `script_integracao_magento2.sql` seção 8.

**Fila (etapa 3)** — `pendencias_integracao` com API `MAGENTO2` no formato do desktop; só empresas com `PROCESSADO_POR =
'WEB'`; envio pelo estado atual; sucesso apaga a linha (se não foi renovada no meio); erro conta em `CONTEUDO_JSON` com
nova tentativa em 5, 15, 60 e 240 min, até 5; depois (ou erro que precisa do usuário) fica "aguardando você" (reenviar
433.68, excluir 433.70). Pendência renovada pelo SAX depois do erro volta a ter as 5 tentativas. NF-e não autorizada
"aguarda" sem gastar tentativa. Rotina a cada minuto (`MAGENTO2_AGENDADO=S`, nunca com `SAX_SEM_CRON`) e conferência
noturna às 02:30 (opção por empresa). Objetos de catálogo ficam na fila sem mexer (etapa 6).

**Estoque** — produtos com `produto_magento2_filial.INTEGRAR_MAGENTO2 = 'S'` e SKU em `produto_magento2_ids`; soma dos
setores de `integracao_magento2_setor_est` por `getEstoqueReal` (`services/compras/setor.js`, ganhou o parâmetro de
fórmula própria); `SINCRONIZAR_ESTOQUE` respeitado com o defeito 7 corrigido (atual = `funEstoqueAtual`, real = fórmula do
sistema, customizado = `FORMULA_ESTOQUE`; fórmula vazia = erro, não 0); sem setor = erro (não zera a loja); negativo = 0;
`is_in_stock`/`status` pelo saldo; MSI em lotes de 100 (`source-items`) ou legado (`stockItems`). As rotinas que mexem em
estoque já geravam a pendência pela rotina única (`services/estoque/integracoes.js`, entrada MAGENTO2): conferido.

**Preço (etapa 4)** — `integracao_magento2_tabela_preco`: 1ª sem grupo = preço base (`base-prices`), com grupo = tier
price por POST (quantidade 1, todos os sites, como o desktop; grupo numérico vira o código pelo `customerGroups/{id}`);
promoção marcada e na validade = `special-price` com `price_to` = validade 23:59:59 e `price_from` mantido enquanto a
promoção é a mesma (senão hoje 00:00); promoção que acabou sai por `special-price-delete`. Valores pelo serviço de preços
(`tabelas.contexto`, índice do indexado). Pendência `PRECO_PRODUTO` pelo `extensoes.aoGravarPreco` (todas as gravações
do serviço) só quando a tabela gravada é da integração, com `INTEGRAR_PRECO <> 'N'` e o produto marcado. Grupo: promoção
sem validade vale no grupo (desktop).

**Retorno (etapa 5)** — sempre pelo `entity_id`. Nota (`NOTA_FISCAL`): comentário com a nota (status opcional), fatura só
com o pedido todo faturado (FI/BM) e se a loja ainda não faturou (`total_invoiced`), envio com o número da nota quando
`ATUALIZA_PEDIDO_ENVIADO_FATURAR = 'S'`. Rastreio: `ship` e, se já houver envio, `shipment/track`. Cancelamento:
`orders/{id}/cancel`; faturado na loja = pendência para o usuário. Geração: gancho no cancelamento da tela de Vendas (na
transação) e varredura a cada minuto dos pedidos importados pela web (o faturamento de venda é do desktop, que não
enfileira pedido importado pela web porque não tem `COD_EXTERNO`). Excluir a pendência marca como avisado.

**Perguntas ao usuário**
1. ⚠ Fatura (invoice) só com o pedido todo faturado; faturamento parcial recebe só o comentário. Serve?
2. ⚠ Avisar a loja com a NF-e ainda não transmitida (situação N) — como o desktop — ou esperar a autorização sempre?
3. ⚠ Estoque real com MSI desconta duas vezes o pedido da própria loja (a loja reserva). Recomendar "saldo atual" nesse caso?
4. ⚠ Grupo de cliente: quantidade fixa 1 e todos os sites (desktop). Precisa de preço por quantidade de verdade?
5. ⚠ Pendências de catálogo de empresa migrada para a web ficam paradas até a etapa 6: manter o desktop enviando
   catálogo (trava só de pedidos/estoque/preço/retorno) ou esperar a etapa 6?
6. ⚠ Avisar alguém (notificação do sino) quando uma pendência esgota as tentativas? Quem?
7. ⚠ Estoque de pedido aprovado com "estoque real": hoje só vai à loja na próxima movimentação ou na conferência noturna.
8. A versão do desktop da seção 8 (`versao_sax/script_integracao_magento2_retorno.sql`) precisa de número reservado e
   autorização para entrar na `versao_script_sax`.

## Etapas 3 a 5 — respostas do usuário (20/11/2026, aprovadas as recomendações)
1. **Fatura** só com o pedido todo faturado no SAX (FI/BM); faturamento parcial recebe só o comentário. Já era assim.
2. **Nota**: a loja só é avisada com a NF-e **autorizada** (`SITUACAO_NFE = 'A'`); a não transmitida (N), em transmissão
   ou rejeitada espera (sem gastar tentativa) e a varredura só enfileira nota autorizada. Diferente do desktop, que
   avisava ao gravar a nota.
3. **MSI com "estoque real"**: vai automaticamente o **saldo atual** (`funEstoqueAtual`), porque a loja já reserva os
   pedidos dela e o estoque real os descontaria de novo. A tela explica isso ao lado da opção. A fórmula própria
   continua valendo como foi escrita.
4. **Preço por grupo**: fica como está (quantidade 1, todos os sites).
5. **Catálogo**: as pendências de catálogo (produto, fotos, marca, grupo, grade, padronizado) continuam com o desktop
   até a etapa 6; a web não mexe nelas. **O ajuste do desktop para respeitar `PROCESSADO_POR = 'WEB'` (decisão 18) deve
   pular só a importação de pedidos e os objetos que a web envia (estoque, preço, nota, rastreio, entregue e status do
   pedido) e continuar processando as pendências de catálogo dessas empresas.**
6. **Sino**: quando uma pendência esgota as tentativas automáticas (ou cai num erro que precisa do usuário), a fila
   cria uma notificação (`utils/notificacao.js`, tipo `MAGENTO2_FILA`, link `param/integracoes/magento2/<empresa>`) para
   os usuários ativos com a 433.68 e a empresa liberada (`usuario_filial`) e para os supervisores. Uma notificação por
   empresa por rodada, com até 10 pendências listadas; cada pendência só entra na rodada em que esgotou (reenviar à mão
   e errar de novo não avisa outra vez; pendência renovada pelo SAX volta a ter as 5 tentativas e pode avisar de novo).
7. **Estoque depois de aprovar ou cancelar pedido** (estoque real): fica como está — vai na próxima movimentação do
   produto ou na conferência noturna.

## Etapa 6 — catálogo SAX → loja (20/11/2026; regras adotadas, a confirmar com o usuário onde marcado ⚠)
Implementação: `services/integracao/magento2/catalogo.js` (+ `catalogo_dados.js`, `fotos.js`), fila (`fila.js`, objetos
de catálogo), rota `POST /integracao/magento2/produto/:id/enviar` (Produtos > Mais ações, 433.68), gancho do grupo/subgrupo
(`services/geral/cadastro_integracoes.js`), do estoque (`services/estoque/integracoes.js`), do preço de grade
(`services/precos/extensoes.js`) e da Alteração dinâmica; script `script_integracao_magento2.sql` seção 9 e
`versao_sax/script_integracao_magento2_catalogo.sql`. Endpoints conferidos no `webapi.xml` do Magento 2.4 (Catalog e
ConfigurableProduct) e nas interfaces (`CategoryRepositoryInterface::save($category)`, `ProductRepositoryInterface::save
($product)`, `ProductAttributeOptionManagementInterface::add` → string, `ProductAttributeOptionUpdateInterface::update`,
`ProductAttributeMediaGalleryManagementInterface::create($sku, $entry)` → id, `LinkManagementInterface::addChild($sku,
$childSku)`, `OptionRepositoryInterface::save($sku, $option)`).

**Fila** — a web processa, nas empresas com `PROCESSADO_POR = 'WEB'`, `MARCA_PRODUTO` (1), `GRUPO_PRODUTO` (2),
`SUBGRUPO_PRODUTO` (3), `PRODUTO` (5), `FOTO_PRODUTO` (7), `GRADE` (11), `FOTO_GRADE` (12) e `CARACTERISTICA_GRADE`, com as
mesmas tentativas, esperas e aviso no sino das etapas 3 a 5. Só o serviço padronizado (`PADRONIZADO`, `FOTO_PADRONIZADO`)
fica com o desktop até a etapa 7. Erro que precisa do usuário (sem conjunto de atributos, SKU repetido, característica sem
atributo na loja, produto novo sem preço base) vai direto para "aguarda você".

**Ajuste do desktop (decisão 18, substitui o item 5 das respostas das etapas 3 a 5)**: nas empresas com
`PROCESSADO_POR = 'WEB'`, o desktop deve pular a importação de pedidos e **todas** as pendências `MAGENTO2`, inclusive as de
catálogo (marca, grupo, subgrupo, produto, fotos, grade), **exceto** `PADRONIZADO` e `FOTO_PADRONIZADO`, que ele continua
enviando até a etapa 7.

**Regras do catálogo**
1. Escopo global: produtos, categorias, opções, configuráveis e fotos são gravados por `/rest/all/V1` (gravar pela visão
   padrão cria valores da visão que escondem as alterações seguintes). Leituras pela URL configurada.
2. Marca: opção do atributo da marca (padrão `manufacturer`, configurável), procurada pelo nome (sem diferenciar
   maiúsculas) antes de criar, criada uma vez e guardada **por empresa** em `principal.magento2_vinculo` (decisão 12; o
   `cad_pmar.MAGENTO2_ID` do desktop é global e não é usado nem alterado). Nome alterado no SAX = rótulo atualizado
   (`PUT .../options/{id}`). Só no rótulo do admin (store 0); o desktop gravava também o da loja 1 fixo.
3. Categorias: grupo debaixo da "categoria raiz" da integração (padrão 2), subgrupo debaixo do grupo, com o corpo do
   Magento (`{"category": {parent_id, name, is_active, include_in_menu}}`), não o da Wapstore; procura pelo nome debaixo da
   mãe antes de criar (não duplica o que o desktop criou); grupo/subgrupo inativo = categoria inativa. Vínculo por empresa.
   Grupo e subgrupo gravados pela web com "Site" geram a pendência (o desktop tem o envio, mas nunca enfileirava).
4. Marca e categorias do produto são criadas na hora quando ainda não existem na loja (não precisa esperar a pendência
   da marca/grupo nem marcar "Site").
5. Produto simples: SKU = o gravado em `produto_magento2_ids` da empresa; sem ele, Nº original (sem Nº original: o código
   do produto ⚠ — o desktop mandava SKU vazio e dava erro); SKU já usado por outro produto/grade da empresa = erro para o
   usuário. Cria (`POST /V1/products`) quando o SKU não existe na loja e atualiza (`PUT /V1/products/{sku}`) quando existe.
   Nome = descrição do e-commerce (ou a descrição); `status` = produto ativo e "ativo no painel"; `visibility` da filial (1
   na variação); `attribute_set_id` da integração — **produto novo sem conjunto configurado não é criado** (sem 4 fixo);
   produto existente não muda de conjunto se nada estiver configurado. Peso em kg pela `DEFINICAO_KILO_GRAMA` (gramas ÷
   1.000; "não definida" usa o `FATOR_PESO_PRODUTO` do desktop, se houver). Medidas pelas características do desktop
   (`CARACTERISTICA_*_ID`), **com a altura** (defeito 8), em códigos de atributo configuráveis (padrões do desktop:
   `correios_width`, `correios_height`, `correios_depth`, `codigo_de_barras` = Nº do fabricante; vazio = não envia).
   `website_ids` = lojas do produto no desktop ou o site da integração; `category_links` = grupo e subgrupo; `description`
   = HTML do e-commerce.
6. Preço e estoque continuam pelas rotinas das etapas 3 e 4: o produto **novo** vai com o preço base (o Magento exige
   preço para criar; sem preço na tabela base nem na grade = erro para o usuário) e põe na fila `PRECO_PRODUTO`,
   `ESTOQUE_PRODUTO` e `FOTO_PRODUTO`. No produto existente o preço não vai no corpo. `url_key` só no produto novo
   (nome + SKU), porque as variações de grade têm o mesmo nome e a loja recusa chave de URL repetida ⚠.
7. Grade → produto configurável (decisão 12): SKU do pai = `grade_magento2_ids` ou Nº original da grade ou `GRADE-<código>`;
   atributos pelas características da grade (de-para da integração, tabela `integracao_magento2_atributo`; sem linha,
   procura pelo rótulo e depois pelo código, como o desktop); valor da característica sem o prefixo "XXX:" (como o desktop)
   vira opção do atributo, criada quando falta; variações como simples (visibilidade 1, SKU = Nº do fabricante; faltando,
   repetido ou igual ao do pai: Nº original + valores, sem o prefixo ⚠ — o desktop deixava "TAM:P" no SKU); opções
   configuráveis (`POST/PUT configurable-products/{sku}/options`) com os valores das variações ativas; ligação pai × filhos
   (`POST .../child`, "já ligado" aceito); **variação inativa sai do pai e fica desativada** (o desktop só não a ligava).
   `PRODUTO` de uma variação de grade marcada envia a grade inteira.
8. Variações contam como "produto ligado" para estoque e preço quando a grade está marcada na empresa (o desktop exigia a
   marcação de cada variação): `skusLigados`, gancho do estoque e do preço.
9. **Preço de grade** (pendente da etapa 4): gravar o preço da grade (`aoGravarPreco({ grade })`) põe na fila o preço de
   cada variação; a variação sem linha numa tabela da integração usa a linha da grade (`grade_tabprecos`).
10. Fotos: só as novas ou com conteúdo alterado (SHA-1 em `principal.magento2_foto` com o id na loja); mudou só a ordem =
    `PUT` do item sem reenviar a imagem; a que saiu do SAX é removida da loja; a 1ª é a principal (image, small_image,
    thumbnail). Lidas como o SAX grava (`GRAVAR_FOTO`/`FOTOS`: imagem no banco ou arquivo na pasta que o servidor da API
    enxerga); foto ilegível = erro e nada é mexido na loja. Na **primeira** sincronização de um SKU pela web, as imagens que
    já estavam na loja (enviadas pelo desktop, que apagava e reenviava tudo) são removidas; depois disso, imagem incluída
    direto na loja não é mexida ⚠. Fotos da grade (configurável) = fotos da 1ª variação ativa (o desktop não enviava).
    Opção "Enviar as fotos" na integração (`ENVIAR_FOTOS`, padrão sim).
11. "Enviar à loja Magento 2" em Produtos > Mais ações (433.68): põe na fila o produto e as fotos (e a grade, se for
    variação de grade marcada) nas empresas ligadas e liberadas ao usuário em que está marcado. A marcação para a loja
    continua no desktop (Integrações > Magento 2 do produto/grade) ⚠.
12. Alteração dinâmica de produtos passa a gerar `PRODUTO` (5) e, na variação de grade marcada, `GRADE` (11) para o
    Magento 2.

**Perguntas ao usuário**
1. ⚠ Produto sem Nº original: SKU = código do produto (o desktop dava erro). Serve?
2. ⚠ `url_key` = nome + SKU nos produtos criados pela web (evita o erro de URL repetida nas variações). Os produtos que
   já estão na loja não mudam de URL. Serve, ou a loja tem regra própria de URL?
3. ⚠ Imagens incluídas direto na loja: removidas só na primeira sincronização de fotos pela web do SKU; depois, ficam.
4. ⚠ Marcar o produto/grade para a loja (Integrações > Magento 2 do cadastro) na web: fica para uma próxima etapa?
5. ⚠ O código da marca/categoria passa a ser por empresa (`magento2_vinculo`); o `MAGENTO2_ID` global do desktop não é
   mais lido pela web. Uma empresa que já usava o desktop é religada pelo nome, sem duplicar.
6. A versão do desktop da seção 9 (`versao_sax/script_integracao_magento2_catalogo.sql`) precisa de número reservado e
   autorização para entrar na `versao_script_sax`; o ajuste do desktop (pular catálogo das empresas WEB) continua pendente.

## Etapa 6 — respostas do usuário (20/11/2026, recomendadas)
1. Produto sem Nº original vai com o código do produto como SKU.
2. Produtos criados pela web levam `url_key` = nome + SKU; os que já estão na loja não mudam.
3. Imagens antigas da loja são removidas só na primeira sincronização de fotos pela web.
4. A marcação do produto/grade para a loja passa a ser feita também na web, junto da etapa 7.
5. O código da marca e das categorias passa a ser por empresa; a web não lê o `MAGENTO2_ID` global do desktop.
As decisões tomadas pelo agente na etapa 6 (escopo global, preço base no produto novo, fotos da 1ª variação ativa etc.)
ficam aprovadas junto.

## Lojas (sites) e vendedor de cada loja (aprovado em 24/12/2026)

1. O cadastro de lojas do desktop (`loja_magento2`, permissão 490) fica como cartão na tela da integração, sem tela
   própria. É compartilhado pelas empresas e gravado na hora; a lista de vendedores é da empresa e vai com o "Salvar".
2. Permissão: a 490 existe em `permissoes_funcoes` e no `PERMISSOES.xml`, mas não está em `permissoes_item` nem em nenhum
   `.TRV`, então ninguém consegue liberá-la. A API aceita a 490 **ou** a da própria integração (1014.01 e 1014.03, ou
   315.01 e 315.03), e o aviso indica a 1014. O banco não muda.
3. Loja em uso (produto, grade, serviço padronizado ou integração) não é excluída: a API responde 409 com os usos, e o
   caminho é inativar. No desktop a exclusão apagava as marcações em cascata, sem avisar.
4. O código do site é obrigatório e não se repete. A conferência é da API, sem índice único no banco.
5. Loja inativa deixa de ser oferecida para novos produtos; os que já estão nela não mudam. No desktop o "ativo" não tinha
   efeito. A regra passa a agir com a marcação de produto e grade pela web (próxima etapa).
6. Vendedor: a loja é o nome como vem no pedido (`store_name`, numa linha só) ou o código (`store_id`). Sem ligação, vale o
   vendedor padrão. Vendedor inativo não entra em ligação nova; o que já estava ligado fica.
7. "Testar conexão" sugere os sites da loja que ainda não estão no cadastro.
