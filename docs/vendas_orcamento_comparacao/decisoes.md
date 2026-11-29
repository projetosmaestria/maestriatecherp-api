# Lançamento de orçamento — decisões aprovadas em 20/11/2026

Comparação em `comparacao.md`. Aprovadas as recomendações:

1. Preço como o desktop (cliente, forma de pagamento, promoção, índice) na rotina única de preços da API — prioridade 1.
2. Desconto máximo pela regra do desktop (produto/tabela/unidade ou forma de pagamento), liberação pelo supervisor 017.14.
3. Preço mínimo conferido; alterar o unitário exige 017.61.
4. Cliente bloqueado/sem crédito/títulos vencidos: aviso no orçamento e bloqueio na aprovação, liberação 017.21.
5. Carteira do vendedor (001.18) aplicada no orçamento.
6. Comissão gravada como o desktop (vend_orca/comis_gerorca), vários vendedores.
7. "Aprovar" com as conferências e efeitos do FuncaoFinalizarOrc (etapa própria).
8. Validade visível, alteração com 017.66.
9. Forma personalizada (017.29), dia fixo do mês e data base — depois das anteriores.
10. Unidade de venda por item (017.65).
11. Sem ajuste manual de tributação por item: vale a regra fiscal do cadastro.
12. "Não aprovar" e "Solicitar aprovação" (017.81): medir o uso nas bases antes de decidir.
13. Projeto, mídia, grades, lotes, cotação de frete e conta corrente do vendedor: medir o uso antes de priorizar.
14. Defeitos da web corrigidos numa entrega à parte, primeiro.

Etapas: 1) defeitos da web + permissões de e-mail/impressão; 2) preço, desconto máximo e preço mínimo; 3) cliente
(bloqueio, crédito, carteira); 4) comissão e vários vendedores; 5) aprovação (conferências e efeitos), validade e
estoque; 6) pagamento negociado, unidade de venda e itens menores.

## Etapa 1 — confirmação (20/11/2026)
Imprimir e enviar por e-mail conferem 017.09 Visualizar (orçamento, OS, contrato em aberto) e 019.08 (pedido), como a
rotina de impressão do desktop (`FuncaoImprimirOrca`), e não 017.08/019.07.

## Etapa 2 — preço, desconto máximo e preço mínimo (decisões 1, 2 e 3) — 20/11/2026

Implementado (sem commit): serviço único `services/precos/venda.js` (só leitura), rotas `POST /pedidos_venda/precos` e
`POST /pedidos_venda/liberacao_preco` (`controllers/vendas/pedido_venda_precos.js`), conferência na gravação
(`pedido_venda_gravacao.js`) e a tela (`saxweb3.0/.../sales_modules/preco_venda.js`).

**Ordem do preço (desktop `CadOrcamentos.pas` LocalizaProdutos 8862-9160 → web):** tabela do item ou promoção (marcada,
maior que zero, validade vazia ou em dia; `PROM_DIRETA = 'N'` usa o preço normal e deixa descontar até a promoção) → × `INDICE`
(indexado) → × `FATOR_VAL` da unidade → × `VAL_FATOR` do cliente (> 0) → + `PERC_ACRESC` do cliente + `ACRESCIMO` da
forma → − `PERC_DESC` do cliente − `DESCONTO` da forma, embutidos no unitário (`APLICAR_DESCONTO_CLIENTE = 'I'`). Vão
para o desconto do item: com `'E'` os dois; só a forma com desconto, o dela; o desconto do produto para o cliente
(`desc_prod`) sempre. Na promoção direta não há descontos automáticos (os acréscimos valem). Serviço: valor do cadastro
+ acréscimos e, sobre isso, − descontos (LocalizaServicos 9288, em cascata como o desktop).

**Desconto máximo e preço mínimo (a mesma conta, como no desktop):** mínimo = preço do cliente com os descontos
automáticos × (1 − máximo), onde o máximo é o de `descmax_prod` (produto, tabela e unidade do item) com `USAR_DESC = 'S'`;
senão o `DESC_MAXIMO` da forma (100 = sem limite; 0 = nenhum); sem forma, nenhum desconto além dos automáticos; na
promoção, `PRECO_MINIMO_PROMOCAO` (com índice/fatores e acréscimos) ou, zerado, o próprio preço promocional. Com 017.14
não há mínimo (`TOTAL_MINIMO` gravado 0, como o desktop). O % global `bloq_venda.DESC_MAXIMO` saiu da gravação e o
`GET /parametros` devolve 100 (é critério do bloqueio de vendas do cliente, etapa 3).

**Unitário (017.61) e tabela do item (017.36):** sem 017.61 o unitário fica bloqueado na tela (aviso de permissão, sem
ocultar) e a API recusa (422) unitário diferente do preço do cliente nos itens novos ou com o unitário alterado; itens
gravados sem mudança não são conferidos de novo (preço antigo e liberações antigas continuam). Tabela do item diferente
da do orçamento exige 017.36. Unitário ausente no corpo = a API usa o preço do cliente (e o desconto automático, se o
desconto também faltar).

**Liberação pelo supervisor:** o desktop pede login e senha de quem tem 017.14 quando `DESCONTO_ACIMA_MAX_SUPERVISOR =
'S'` e grava um log (editValDescProdExit 26167, edtPerDescProdExit 29940, edtValUnitProdExit 31447). Equivalente seguro na
web: o supervisor informa usuário e senha no próprio modal (conferidos pela rotina do login: tentativas erradas contam e
bloqueiam), a API devolve um código assinado válido por 30 minutos, só para o usuário que pediu, aquele produto e até
aquele valor líquido; registro na auditoria ao liberar ("Liberação de preço mínimo") e na gravação do orçamento. Com o
parâmetro desligado, 409 (só quem tem 017.14 vende abaixo do mínimo).

**Defeitos do desktop não copiados:** mínimo sem fator da unidade/índice/cliente; `PRECO_MINIMO`/`PRECO_MINIMO_PROMOCAO`
zerados liberando desconto ilimitado; desconto em dobro no RecalcularNEW; `VAL_MIN` sem valor inicial; liberação só
oferecida quando o desconto possível é zero (aqui sempre que passar do mínimo); com `'E'` o desconto da forma se perdia;
índice 0 zerava o preço; cálculo do mínimo diferente em cada rotina (vale o do recálculo da forma, 5509-5527).

**Opções tomadas onde a decisão era ambígua (respondidas em 20/11/2026 — ver abaixo):**
1. Sem forma de pagamento escolhida e produto sem `USAR_DESC`: nenhum desconto manual (como a inclusão do item no
   desktop; o recálculo da forma do desktop liberava 100%).
2. Serviços: limite pelo `DESC_MAXIMO` da forma (o desktop não limita serviço); sem forma, sem limite.
3. O desconto máximo vale por cima dos descontos automáticos (cliente, forma, produto do cliente), que nunca são barrados.
4. Trocar cliente, forma ou tabela reprecifica os itens (sem 017.61 sozinho, com aviso; com 017.61 pergunta) e o
   desconto do item volta ao automático (o desktop mantinha o % digitado, limitado ao máximo).
5. Acréscimos (cliente e forma) entram no preço mínimo: o vendedor não "desconta" o acréscimo da forma.
6. `ALTERAR_VALOR_UNITARIO_PRODUTO`, `BUSCAR_TAB`, `EDITAR_VAL_UNIT`, tipo de tabela CM/UC (017.18) e grades ficam só no
   desktop nesta etapa; a troca da tabela do cabeçalho continua sem a 017.36 na API (só a do item é conferida).

### Respostas às perguntas da etapa 2 (aprovadas em 20/11/2026)
1. Sem forma de pagamento e produto sem `USAR_DESC`: nenhum desconto manual além dos automáticos — **confirmado**.
2. Serviços limitados pelo `DESC_MAXIMO` da forma — **confirmado**.
3. Desconto máximo por cima dos automáticos e acréscimos dentro do mínimo — **confirmado**.
4. Reprecificar (troca de cliente, forma ou tabela): o unitário vai ao preço novo e o **% de desconto digitado fica**
   quando cabe no novo limite; quando não cabe, vai ao máximo permitido (ou ao automático, se maior) e a tela avisa
   quais itens mudaram (de X% para Y%). A liberação do supervisor vale só para o preço/valor liberado: item liberado
   que fica abaixo do novo mínimo mantém o % e volta a precisar de liberação (aviso). Mesma regra na web
   (`preco_venda.js` `novoDesconto`) e no aplicativo (`preco_venda.dart` `novoDescontoVenda`).
5. **Tabela do cabeçalho também exige 017.36.** Tabela padrão como o desktop (CadOrcamentos.pas 7356 e 7562-7600): a
   padrão do cliente (`tabprecos_cliente.PADRAO = 'S'`), senão a padrão do usuário logado (`tabprecos_vendedor`), senão
   a da empresa (`TABELA_PRECO_PADRAO_ID`); sem nenhuma, a marcada como padrão no cadastro de tabelas. Na API: orçamento
   novo sem tabela recebe a padrão; tabela diferente da padrão (ou, na edição, da gravada) sem 017.36 = 422 com o
   caminho. `POST /pedidos_venda/precos` devolve `tabela_padrao`. Na tela: o campo continua visível e, sem a 017.36, o
   clique mostra o "Acesso Negado"; ao trocar o cliente (e sempre, sem a 017.36) a tabela vai para a padrão.
6. **Aplicativo agora:** preço do cliente por `POST /pedidos_venda/precos` ao escolher produto, cliente, forma ou
   tabela (desconto automático, mínimo, desconto máximo, de onde veio o preço), unitário bloqueado sem a 017.61 com o
   "Acesso Negado", aviso abaixo do mínimo, liberação do supervisor (usuário e senha → `liberacao_preco`, código no
   item da gravação), tabela padrão do desktop e a troca da tabela com 017.36, reprecificação pela regra do item 4.


## Ações rápidas do orçamento (itens de esforço pequeno, aprovados) — 29/11/2026

Implementado (sem commit, ramo `tarefa/orcamento-acoes-rapidas` na API e no front):
1. **"Finalizar (virar pedido)"** da grid, da prévia e da visualização (`POST /pedidos_venda/:id/aprovar`, nome do
   desktop "Finalizar (converter em Pedido)"): a mesma rotina do `PUT` com `finalizar` (`pedido_venda_gravacao.js`
   `finalizar()`), sem mudar o registro — itens, transação, parcelas × total, regras dos parâmetros, preço mínimo,
   desconto máximo do vendedor (422 `autorizacao_desconto`; a tela pede a autorização e finaliza de novo) e o recálculo
   dos impostos. Só a 017.11 (não a 017.06), como a consulta do desktop. O aviso "sem transação" da tela saiu: sem
   transação a API recusa (422), como no "Salvar e finalizar".
2. **Mais ações** (lista e prévia; permissão da fase no front e na API, auditoria): Destacar/Retirar destaque (017.43 /
   019.24, `DESTACAR`, linha realçada na grid), Pronta-entrega (017.19 / 019.13), "Aprovado pelo cliente"/"Retirar
   aprovação" (017.26, `DATA_APROV`/`HORA_APROV`, continua EA, log do desktop "APROVAÇÃO DE ORÇAMENTO DE VENDA - Cód.: N"
   / "NÃO APROVAR DE ..."), Alterar vendedor também no orçamento/OS (019.37). Destacar e pronta-entrega valem também em
   Pedidos (o desktop tem as duas ações lá, com 019.24/019.13).
   **Diferença consciente do desktop:** o "Aprovar" do desktop (`TPedidoUtils.aprovar`) só grava `DATA_APROV` na OS; no
   orçamento (TIPO 1/2) ele só grava o log. Na web a data vale também no orçamento (decisão aprovada), para o vendedor ver
   e filtrar os aprovados pelo cliente; o desktop continua lendo a coluna só na OS.
3. **Catálogos** (filtro avançado e colunas juntos): destacado, pronta-entrega, prioridade (Alta/Média/Baixa),
   impresso, gerado no sistema/fora (orçamentos), com itens de contrato/cortesia/garantia (orçamentos e OS), lote de
   orçamentos/pedidos (`LOTE_PED`), lote/série dos itens (`lotes_series_orca` + `lotes_series`) e aprovado pelo cliente
   em (orçamentos e OS). Fora da tela de contratos.
4. **Permissões**: XLSX/CSV dos orçamentos com 017.64 e PDF com 017.08 (o menu Exportar só fica bloqueado sem as duas;
   Pedidos e OS continuam com 019.07/017.08 em tudo); excluir observação (`DELETE /pedidos_venda/:id/observacoes/:obs`)
   com 017.25 / 019.22. **017.79 não foi aplicada ao "Histórico de status"**: no desktop a consulta do log de status é
   livre e a 017.79 (019.36 nos pedidos) só abre a janela que move o status pelo log (`TFrmLogStatusOrdemServico`), que
   a web não tem (a troca de status é o "Alterar status", 017.53).
5. **Busca de cliente do lançamento**: o componente comum `helpers/buscas/cliente.js` (ampliado com `aoEditar`, o botão
   "Alterar cadastro do cliente" no cartão, via `acaoItem` do `modal_busca.js`); `sales_modules/busca_cliente.js` saiu.


## Itens M do orçamento (consulta 017) — 29/11/2026

Implementado no ramo `tarefa/orcamento-itens-m` (API e front), com as recomendações aprovadas:

1. **Exportar itens** (botão Excel do desktop, `GerarExcelProdutos`, 017.64): `GET /pedidos_venda/itens` com os filtros e a
   visibilidade da listagem (`consultaDaTela`, que agora também aceita `codigos=`), permissão da exportação da tela
   (017.64 orçamentos, 017.08 OS, 019.07 pedidos). Front: `<rota>/exportar/itens/{xlsx|csv}` (`ListagemVendas::exportarItens`):
   menu Exportar da listagem ("Dos selecionados ou filtrados") e "Mais ações" do registro e da visualização; acima de
   1.000 itens em segundo plano (Notificacoes::exportar, mesma rota).
2. **Atualizar custos e valores** (017.70, `uAtualizacaoValoresOrcamento.pas`): `POST /pedidos_venda/atualizar_valores/previa`
   e `POST /pedidos_venda/atualizar_valores` (até 50 por vez; grid com os selecionados e "Mais ações"). Grava pela rotina
   do PUT (`pedido_venda_gravacao.js atualizarValores`): preço mínimo, 017.61, impostos, versão e auditoria; parcelas na
   proporção do novo total (mesmos vencimentos e tipos). Decisões tomadas: o unitário vai ao preço do cliente
   (`services/precos/venda.js`), o % de desconto fica quando cabe no novo mínimo, senão vai ao máximo (nunca abaixo do
   automático); padronizado e item sem preço na tabela mantêm o preço; manter o preço atual de um item exige 017.61;
   `ATUALIZA_PRECO_ORCAMENTO_PEDIDO` e `ATUALIZA_CUSTO_ORCAMENTO_PEDIDO` (empresa: Nunca/Sempre/Perguntar) valem na ação
   (Perguntar = chave na prévia); `ATUAL_ORC_FINAL` não é usado na ação manual (no desktop ele desliga a ação inteira);
   o "manter desconto vencido" (017.68) e a pergunta "valor abaixo do promocional/mínimo" (017.69) não foram trazidos:
   a promoção vencida já sai do preço do serviço único e o mínimo é respeitado pelo ajuste do desconto.
   **Custo dos itens:** a gravação da web passou a gravar `pro_orca.CUSTO_MEDIO/ULT_CUSTO` e `ser_orca.CUSTO_MEDIO/ULT_CUSTO`
   na inclusão do item (antes ficavam zero), como o desktop (`services/vendas/custo_item_venda.js`).
3. **Anexos** (017.77 em aberto / 019.38 no pedido; tabelas `anexo` + `anexo_pedido` do desktop): `GET/POST
   /pedidos_venda/:id/anexos`, `GET/DELETE /pedidos_venda/:id/anexos/:anexo`. Consultar e baixar com a consulta do
   registro; incluir e remover com a permissão. Até 5 por envio, 20 por registro, 10 MB (menos se o `max_allowed_packet`
   for menor), PDF/JPG/PNG/Word/Excel/texto; `TIPO_ARQUIVO` gravado como o desktop ('.PDF'). Excluir o orçamento apaga os
   arquivos exclusivos dele. **Anexo obrigatório:** `parametros.OBRIGATORIO_ANEXO_PEDIDO = 'S'` e o tipo de pedido com
   `OBRIGATORIO_ANEXO_PEDIDO = 'S'` → o Finalizar e o "Salvar e finalizar" listam a pendência em "Corrija antes de
   finalizar". Catálogos: coluna "Anexos" e filtro "Com anexo".
4. **Relatório do Imprimir** (017.08; `TFRM_RelatorioOrcamentos`): `GET /pedidos_venda/relatorio` e a página
   `general/quotes/relatorio` (analítico/sintético, agrupar por cliente/status/empresa/vendedor/tipo de pedido, produtos e
   serviços, margem com 017.42, outros vendedores com 017.47), segundo plano acima de 1.000 registros.
5. **PDF no e-mail** (`RELATORIO_ORCAMENTO_ANEXO_EMAIL`, nível empresa, incluído no catálogo de parâmetros): o "Enviar por
   e-mail" de orçamento e pedido (tipos 1 e 2) gera o PDF do modelo de documento padrão no front
   (`general/quotes/email_pdf/:id`, Dompdf) e a API anexa (`POST /pedidos_venda/:id/email` com `anexo`, só PDF até 15 MB).
   Sem modelo, o e-mail sai sem o PDF e a tela avisa. OS e contrato não levam o anexo (como o desktop).

Revisão do banco (29/11/2026, engepad e demo): `anexo` (PK ID) e `anexo_pedido` (PK, índices e chaves estrangeiras com
ON DELETE CASCADE para `cad_orca` e `anexo`) já existem e servem; 0 órfãos e 0 repetidos nas duas bases; sem mudança de
estrutura e sem script. `tipos_pedidos.OBRIGATORIO_ANEXO_PEDIDO` sem nulos. engepad: 1.740 de 9.610 itens de orçamento com
custo zero (entre eles os gravados pela web antes deste ramo; "Atualizar custos e valores" preenche).
