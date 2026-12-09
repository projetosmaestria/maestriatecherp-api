# Vendedores e comissão do pedido gravado pela web e pelo aplicativo

Data: 03/12/2026. Pedido do usuário: "pode seguir com a decisão 12" (decisão 12 de `levantamento_pedido.md`: o pedido gravado pela web e pelo aplicativo passar a gravar os vendedores do pedido e a comissão do pedido).

Fontes:
- desktop `../newsax`, ramo develop: `Forms And Units/VENDAS/CadOrcamentos.pas`, `VENDAS/FuncoesVendas.pas`, `VENDAS/uAlteraVendedor.pas`;
- bases do servidor de testes, consultadas só para leitura (últimos 12 meses, orçamentos e OS).

Decisões aprovadas em 03/12/2026: "todas como recomendado".

## 1. O que o desktop faz

1. **Lista de vendedores do pedido (`vend_orca`).** Todo orçamento, pedido, OS ou contrato gravado grava a lista, com ou sem a comissão sobre o pedido (`CadOrcamentos.pas` 19666-19712). Ela é a usada pelo Gerador sobre pedido e pelo faturamento (os vendedores da nota vêm dela, `FuncoesVendas.pas` ~4393).
   - 1º: o vendedor do pedido (`LocalizaVendedor`, 5284). Vendedor repetido mais abaixo é recusado (5313).
   - Secundário, pelo parâmetro `VENDEDOR_SEC` no registro novo (7600-7692) e na troca de cliente ou vendedor (5396, 7754): `L` acrescenta o usuário logado, se for outro; `C` acrescenta o vendedor do cadastro do cliente; `V` nenhum.
   - Associados do vendedor (`assoc_vend`, `InserirAssoc` 3082 → `InserirVend` 2596, sem repetir).
   - Indicações incluídas à mão (menu "Vendedores/Indicações").
   - Vendedor 0 ou vazio vira o vendedor do pedido na gravação (19672).
2. **Comissão do pedido.** Com `COMIS_ORC = S`, a comissão de cada item é calculada (`ComissaoAuto` na tabela temporária `comis_orca`) e gravada em `comis_gerorca` por vendedor comissionado, mais os totais de `vend_orca` (19574-19662). Ao faturar, é calculada de novo pelo pedido (`FuncoesVendas.pas` 8936 → `GeraComissaoOrcamento`). Com uma lista de um vendedor só gravado como 0, o faturamento troca pelo vendedor do cabeçalho (18062).
3. **"Alterar vendedor"** (`uAlteraVendedor.pas` 92-102) troca o código em `cad_orca`, `vend_orca` e `comis_orca`, mas deixa `comis_gerorca` no vendedor antigo (defeito).

## 2. O que a API fazia

- `POST`/`PUT /pedidos_venda` (`controllers/vendas/pedido_venda_gravacao.js`, usado pela web, celular, checklist e aplicativo) não gravava `vend_orca` nem `comis_gerorca`.
- `PUT /pedidos_venda/:id/vendedor` (019.37) só trocava `vend_orca` quando a lista já existia.
- As integrações da API (Plug4Market, Magento 2) não gravam `vend_orca`; a importação da planilha de serviços grava.

## 3. Medição (servidor de testes, só leitura)

- Bases com a comissão sobre o pedido: pedidos sem a lista são quase todos de integração (código externo). Base A: 3.406 sem a lista, 3.350 de integração e 56 sem código externo (web, aplicativo ou importação). Bases B e C: todos os sem lista são de integração. As notas desses pedidos têm a comissão gravada zerada: o desktop não paga comissão sobre eles.
- Bases com a comissão sobre o faturamento: as notas dos pedidos sem lista continuam com vendedor (o faturamento usa o vendedor do cabeçalho). Impacto pequeno.
- Pedidos com mais de um vendedor são comuns (dezenas de milhares numa base com `VENDEDOR_SEC = L`). Associados de vendedor quase não são usados (1 registro).

## 4. Decisões aprovadas (03/12/2026)

| # | Assunto | Decisão |
|---|---|---|
| 1 | Quando gravar a lista | Sempre, em todo orçamento, pedido, OS ou contrato da web e do aplicativo, como o desktop. |
| 2 | Quem entra num registro novo | Como o desktop: vendedor do pedido, secundário do `VENDEDOR_SEC` e associados. Nunca vendedor 0. |
| 3 | Lista na tela | Não agora: a API monta a lista; indicações continuam no desktop. |
| 4 | Troca de vendedor ao editar em aberto | Troca só o 1º da lista; secundários e indicações ficam. Se o novo já estava mais abaixo, essa linha sai. Registro sem lista ganha a lista. |
| 5 | Comissão do pedido (`COMIS_ORC = S`) | Calculada ao salvar o registro em aberto (novo, alterado, finalizado, atualizar custos e valores), pelo cálculo do Gerador sobre pedido. |
| 6 | Falha no cálculo | A lista é gravada na transação do pedido; a comissão é calculada logo depois, à parte. Se falhar, o pedido fica gravado e a resposta avisa para usar o Gerador. |
| 7 | "Alterar vendedor" (019.37) | Cria a lista quando falta; com `COMIS_ORC = S`, recalcula a comissão do pedido no novo vendedor (corrige o defeito do desktop). Notas já faturadas seguem pelo Gerador. |
| 8 | Pedido aprovado (só dados gerais) | Não recalcula. |
| 9 | Pedidos já gravados sem a lista | O Gerador sobre pedido cria a lista com o vendedor do cabeçalho quando o pedido não tem código de integração (amplia a decisão 9a de `levantamento_pedido.md`); os de integração continuam "Sem vendedor". Sem script de banco. |
| 10 | Integrações da API | Continuam sem a lista, como as integrações do desktop. |
| 11 | Ajuda e novidade | Revisar o post 8410 e o de Pedidos/Orçamentos; sem novidade (o usuário não vê nada novo na tela). |

Comissão por parcela com o pedido sem parcelas: os itens ficam sem comissão (como no Gerador); a resposta avisa só quando o registro é finalizado (o orçamento em aberto costuma não ter parcelas).

## 5. Implementação (etapa 1, API)

- `services/vendas/comissao_motor/pedido_vendedores.js`: `gravarVendedores` (lista, decisões 1, 2 e 4) e `calcularComissao` (decisão 5; grava pela mesma `gravarPedido` do Gerador).
- `controllers/vendas/pedido_venda_gravacao.js`: lista na transação de criar e alterar (em aberto); comissão depois da transação (`comissaoDoPedido`, decisão 6); pedido aprovado sem mudança (decisão 8).
- `controllers/vendas/pedido_venda_acoes.js`: "Alterar vendedor" (decisão 7).
- `services/vendas/comissao_motor/pedido.js` e `pedido_dados.js`: lista criada pelo Gerador (decisão 9; `COD_EXTERNO` é numérico, 0 = sem integração), aviso "lista_criada" e log de usuário.
- `utils/parametros_catalogo.js`: `VENDEDOR_SEC` passa a valer no SAX Web e no aplicativo.
- Demo (`demo/dados/comissoes_pedido.js`): o pedido "Sem vendedor" passa a ser de integração e entra um pedido antigo da web sem a lista.
- Testes: `test/vendas/pedido_vendedores.test.js` (13) e o mock do serviço nos testes antigos da gravação; ponta a ponta no demo (lista com `L`, troca do 1º, comissão de 3% e 5% conferida, sem comissão por faturamento, "Alterar vendedor" sem lista, Gerador simulando e gravando).

## 6. Outros caminhos que criam registro de venda (04/12/2026)

Pedido do usuário: "pode remover a rota antiga e resolver os dois casos que citou".

| Caminho | Antes | Agora |
|---|---|---|
| Duplicar (`POST /pedidos_venda/:id/duplicar`, 017.12) | copiava a lista, sem comissão | lista copiada (criada se o original não tinha) e comissão calculada |
| Adendo de contrato (`.../contrato/adendo`) | copiava a lista só com os itens, sem comissão | idem |
| Renovação de contrato (`.../contrato/renovar`) | copiava a lista, sem comissão | idem, já com o reajuste |
| Reajuste de contratos (`POST /pedidos_venda/contratos/reajuste`, 017.84) — pedido de 05/12/2026 | mudava itens e parcelas, a comissão ficava com o valor antigo | lista conferida na transação e comissão recalculada com o valor novo; falha vira um aviso com os contratos |
| Planilha de serviços (gerar e recalcular tributos) | lista só com o usuário, sem comissão | a mesma lista (como o desktop) e comissão calculada; falha vira um aviso com os pedidos |
| `POST`/`PUT /pedido` antigo | gravava sem lista e sem comissão | **removido** (nenhuma tela, aplicativo ou programa usava; o `SalvarOS` da tela antiga de OS do front, que não abria mais, saiu junto) |
| Plug4Market e Magento 2 | sem lista e sem comissão | sem mudança (decisão 10) |

Todos usam `pedido_vendedores.avisoComissao(codigo)`: só calcula com `COMIS_ORC = S`, depois da transação, e a falha vira aviso. Testado no demo (duplicar com e sem lista, adendo de contrato sem lista, renovação com 10% de reajuste, reajuste de contrato existente, planilha gerar/recalcular e sem cálculo com a comissão sobre o faturamento).

Pendências: etapa 2 (posts da wiki, testes de tela, artefato e backlog) feita em 03/12/2026; a revisão do post 8410 com estes caminhos entra com o envio.
