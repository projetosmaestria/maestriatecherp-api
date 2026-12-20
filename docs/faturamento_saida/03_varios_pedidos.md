# Faturamento de saída, etapa 3: vários pedidos numa nota e Finalizar e faturar

- **Data:** levantamento e aprovação em 06/12/2026; implementação no mesmo dia (ramo `tarefa/faturar-varios-pedidos`, API e web).
- **Pedido do usuário:** levantar os caminhos de faturamento que ficaram fora das etapas 1 e 2. Na aprovação: etapa 3 = vários pedidos do mesmo cliente numa nota (1a) + "Finalizar e faturar" (3d). As decisões 1 a 13 abaixo ficam aprovadas como recomendadas.
- **Fontes:**
  - desktop `../newsax` (ramo develop, commit 9cee5671 de 04/12/2026): `Forms And Units/VENDAS/PedidosCliFor.pas`, `VENDAS/NF.pas`, `VENDAS/FuncoesVendas.pas`, `VENDAS/OrdensFatur.pas`, `VENDAS/ORCAMENTOS.pas`, `VENDAS/CadOrcamentos.pas`, `Resources/Permissoes/PERMISSOES.xml` e `VENDAS-TREEVIEW.TRV`;
  - bases medidas só com SELECT/SHOW (2025–2026, notas não canceladas): `engepad` (base de testes) e as cópias locais `gdprolmar`, `gdpuniagro` e `gdpkine` (parciais, sem `ordens_fatur`/`fatur_ordem`/`log`).
- **Etapas anteriores:** etapa 1 (faturar pedido, `01_faturar_pedido.md`) e etapa 2 (nota de saída manual, `02_nota_saida_manual.md`). A etapa 3 usa o mesmo núcleo.

## Resumo

Vários pedidos do mesmo cliente, empresa, transação e responsável financeiro vão numa nota só, pela mesma janela e pelo mesmo núcleo do faturar pedido (etapa 1), numa transação só. Não há rota nova: as duas rotas da etapa 1 aceitam a lista de pedidos.

- `GET /pedidos_venda/:id/faturar?pedidos=828,829`: prévia com a lista dos pedidos (cliente, forma de pagamento, vendedores), o que impede juntá-los (`pendencias`), os itens e as parcelas de cada pedido, as parcelas juntadas (mesma forma) ou as formas e os tipos de recebimento para escolher (formas diferentes).
- `POST /pedidos_venda/:id/faturar` com `pedidos: [827, 828, 829]`, `itens: [{ pedido, tipo, sequencia, quantidade }]` e, quando as formas diferem, `forma_pagamento` (e `tipo_recebimento`, opcional). Resposta com a nota, os títulos e `pedidos: [{ pedido, situacao, situacao_separacao }]`.

Na web: a listagem de Pedidos de venda ganhou o botão **Faturar (N)**, que age sobre os pedidos marcados na grid, e o orçamento ganhou **Finalizar e faturar** (visualização) e **Salvar, finalizar e faturar** (edição), que finalizam pela API que já existe e abrem a janela de faturar em seguida.

## Levantamento (resumo)

| Caminho | Uso medido (2025–2026) | Decisão |
|---|---|---|
| 1a. Vários pedidos pela nota de saída manual ("integrar pedidos", 031) | engepad 17 notas (até 3 pedidos); prolmar 201 notas / 588 pedidos (até 17); puniagro 51 notas / 119 pedidos (até 9) | **Entrou**, pelo faturar pedido (não pela nota manual) |
| 1b. Vários pedidos pelo `Faturar` (ordem com "agrupar") | 0 em todas as bases: quebrado desde 2019 | Fora (o 1a cobre) |
| 2a. Ordens de faturamento 330 | engepad 0 ordens; tabela inexistente nas cópias | Fora; medir nas bases com contratos |
| 2b. Ordens de faturamento de nota 469 | engepad 0 | Fora |
| 3a. Multifaturamento | `MULTI_FATURAMENTO = N` nas 8 bases | Fora |
| 3b. Divisão percentual entre empresas | 0 | Fora |
| 3c. Faturar pelo recebimento | `FATURAR_AO_RECEBER_PARCELA = N` nas 39 empresas | Fora (junto com contratos) |
| 3d. Finalizar e faturar | indício: pedido cadastrado, aprovado e faturado no mesmo dia em 18% (engepad) a 74% (prolmar) | **Entrou** |
| 3e. Faturamento de contrato | 0 contratos nas bases locais | Pendente de medição |

### Como o desktop junta pedidos (1a)

- Na Saída (`TForm_NF`), com transação de integração obrigatória ou opcional, abre a janela `TForm_PedidosCliFor` (`VENDAS/NF.pas:13742-13783` e `16614-16716`); há ainda "Pedidos de um cliente" e "de vários clientes" (`NF.pas:49879` e `49525-49647`).
- `VENDAS/PedidosCliFor.pas`: lista em `ExibirDados` (l. 186-300, situações AI/AP/FP/FI na l. 298), colunas de marcação N/F (l. 344-394), itens escolhidos na tabela de trabalho `itensped_nf` por usuário (l. 781-810 e 876-882). No OK (`btnOKClick`, l. 666-830): aviso de tipos de pedido com dias de parcela diferentes (l. 727-733), **bloqueio quando os vendedores distintos de `vend_orca` passam o `MAX_VEND` da série (l. 745-757)** e aviso de itens acima do máximo da série (l. 776-829).
- Gravação: `cad_nf.PEDIDO = 0` com mais de um pedido (`NF.pas:29501-29507`; o levantamento citava 29519-29525, deslocado), `pedidos_nf` por pedido (`NF.pas:33805-33833`), `itens_ped_fatur` (l. ~33940-34130), `lotes_series_ped_fatur` (l. 34045), comissão dos pedidos (`AtualizaComissaoPed`, l. 10495).
- O desktop **não** exige a mesma forma de pagamento, o mesmo vendedor nem o mesmo setor: prolmar junta formas diferentes em 42 de 201 notas e vendedores diferentes em 70; puniagro 14 e 15 de 51. Clientes diferentes numa nota: 0 em todas as bases.
- Hoje na API: a nota manual recusa transação de integração obrigatória (`services/vendas/nota_saida/regras.js`), 26% das saídas da engepad.

### Defeitos do desktop (não copiados)

| Defeito | Arquivo:linha |
|---|---|
| Aviso de "valor total da seleção igual a zero" nunca aparece (a variável `Zerado` nunca vira verdadeira) | `PedidosCliFor.pas:668, 700, 759` |
| Resultado de `isPedidoParcelaValidoFaturamento` ignorado | `PedidosCliFor.pas:717` |
| Cliente em branco lista pedidos de qualquer cliente | `PedidosCliFor.pas:244-246` |
| Tabela de trabalho `itensped_nf` por usuário, não por janela | `PedidosCliFor.pas:781-810` |
| `Faturar` com vários pedidos: parâmetro `:ISS_RET` × `ParamByName('ISSRET')`, falha sempre (desde 2019) | `FuncoesVendas.pas:3200` e `3219` |
| Totais com `Group By CLIENTE` e só a 1ª linha lida | `FuncoesVendas.pas:3185` |
| Ordem 330 agrupada lê `Group_Concat` com `.AsInteger` | `OrdensFatur.pas:1333` e `1583` |
| Finalizar e faturar: `pedido.Faturado` lido de objeto antigo | `ORCAMENTOS.pas:6227-6234` |
| "Faturar expresso" pula a validação de crédito | `ORCAMENTOS.pas:1735-1746` |

### Finalizar e faturar (3d) no desktop

Menu "Finalizar e faturar" da consulta de orçamentos (`ORCAMENTOS.pas:6214-6245`): finaliza (`FuncaoFinalizarOrc`, 017.11 na l. 6177) e, se virou pedido, fatura (`ppFaturarF9Click`, l. 1639-1733, 019.16). No cadastro, a caixa "Faturar" (`CadOrcamentos.pas:31077-31079`) só com "Finalizar" (017.11, l. 13825), tratada em `ORCAMENTOS.pas:5052-5193`.

## Decisões aprovadas em 06/12/2026

1. **Escopo** — aprovada em 06/12/2026: (a) vários pedidos numa nota e (b) "Finalizar e faturar". Fora: agrupar pelo `Faturar`/ordem 330, ordem 469, multifaturamento, divisão percentual, faturar pelo recebimento e contratos.
2. **Caminho** — aprovada em 06/12/2026: seleção na listagem → "Faturar (N)" abre a mesma janela da etapa 1. Gravação pelo mesmo núcleo, numa transação só.
3. **Junção** — aprovada em 06/12/2026: mesmo cliente, empresa e transação; senão 422 listando os pedidos que não batem (a tela avisa antes).
4. **Forma de pagamento** — aprovada em 06/12/2026: formas diferentes → a janela pede uma forma para a nota e as parcelas são refeitas; com a mesma forma, as parcelas dos pedidos são mantidas.
5. **Vendedores** — aprovada em 06/12/2026: barrados só acima do `MAX_VEND` da série (`PedidosCliFor.pas:745-757`); a comissão de cada item segue o vendedor do pedido dele.
6. **Vínculos** — aprovada em 06/12/2026: com mais de um pedido, `cad_nf.PEDIDO = 0` e cada pedido em `pedidos_nf`, `itens_ped_fatur` e `lotes_series_ped_fatur`. Exclusão/estorno devolve saldo e situação de **todos** os pedidos.
7. **Quantidades e crédito** — aprovada em 06/12/2026: as regras de quantidade da etapa 1 valem por pedido; o crédito é conferido uma vez, pelo total da nota.
8. **Permissão** — aprovada em 06/12/2026: 019.16 (Pedidos > Faturar), não a 031.
9. **Limite** — aprovada em 06/12/2026: até 50 pedidos por nota (422 acima).
10. **Nota manual** — aprovada em 06/12/2026: continua recusando transação de integração obrigatória, com a mensagem apontando o caminho (marcar os pedidos na listagem → Faturar).
11. **Defeitos** — aprovada em 06/12/2026: não copiar o aviso de valor zero que nunca aparece, a validação de parcelas ignorada nem a lista com cliente em branco.
12. **Finalizar e faturar** — aprovada em 06/12/2026: exige 017.11 e 019.16; fica visível com o aviso de permissão (`bloqueio_permissao`); o "Salvar e finalizar" continua oculto sem 017.11, como hoje. Finaliza pela API existente e abre a janela de faturar. O crédito é sempre conferido.
13. **Aplicativo** — aprovada em 06/12/2026: fora desta etapa.

### Decisões complementares (tomadas na implementação, a confirmar na revisão)

- `MAX_VEND = 0` na série = sem limite (as séries do demo têm 0; a engepad tem 999). O limite só é conferido com mais de um pedido.
- Também é exigido o mesmo **responsável financeiro** (os títulos vão para um só).
- Mesma forma: as parcelas são juntadas pela posição (parcela 1 com parcela 1...), somando os valores e ficando com o vencimento mais tarde. Mesmo com a mesma forma, a janela deixa escolher uma forma para refazer as parcelas.
- Parcelas refeitas pela forma contam a partir de hoje; o tipo de recebimento é o escolhido, senão o comum aos pedidos, senão o padrão do cliente (422 se nenhum).
- Sem forma escolhida, cada pedido precisa ter parcelas a faturar (422 "Pedido N: não tem parcelas a faturar...").
- Observações da nota: as digitadas na janela, senão as observações distintas dos pedidos juntadas com " | ".
- O pedido base (frete, setor, endereço) é o de menor código, que também é a ordem das travas.
- A conferência de bloqueio de venda (pedidos em aberto do cliente) desconsidera todos os pedidos que estão sendo faturados.
- A validação de transação que totaliza a nota (`TOTAL_NF = 'A'`) com pedido de parcelas separadas por produto/serviço passou a valer também para um pedido só.
- Comissão por item: o item comissiona só os vendedores do pedido dele (sem ligação, vale para todos, como antes). A ligação é exata: os itens da nota e os vínculos de `itens_ped_fatur` são gravados na mesma ordem, pedido a pedido, então o k-ésimo vínculo de produto (ou de serviço) é o item k da nota. Só quando a quantidade de vínculos ou o produto de alguma posição não confere (nota gravada por outro caminho, como o desktop) o item é achado pelo código do produto/serviço, primeiro o de mesma quantidade (ajuste de 20/12/2026: pela quantidade, o mesmo produto em dois pedidos com unidades diferentes trocava os vendedores).

## Entregas

- **API:** `services/vendas/faturar_pedido/` (`regras.js`, `dados.js`, `gravacao.js`, `previa.js`, `index.js`), `controllers/vendas/pedido_venda_faturar.js` (lista de pedidos, limite, visibilidade por filial de cada pedido), `routes/vendas/pedidos_venda.js` (documentação), `services/vendas/bloqueio_venda/conferencia.js`, `services/vendas/comissao_motor/{dados,calculo}.js`, `services/vendas/nota_saida/regras.js` (mensagem da decisão 10). Auditoria por pedido ("faturado na nota X junto com o(s) pedido(s) ..."). Testes jest em `test/vendas/faturar_varios_pedidos.test.js` e ampliações nos testes do controller, do estorno, da comissão e da nota manual.
- **Web:** listagem de pedidos (`app/Views/general/sales/listagem_vendas.php`, `public/dist/js/general/sales/utils/listagem_vendas.js`), janela de faturar (`public/dist/js/general/sales/utils/faturar_pedido.js`), Finalizar e faturar (`app/Views/sales/budget.php`, `public/dist/js/general/sales/visualizar.js`, `public/dist/js/general/sales/utils/acoes_vendas.js`, `public/dist/js/pages/sales_new.js`).
- **Demo:** `demo/dados/faturar_varios_pedidos.js` (três pedidos da Pinturas Arco-Íris com formas e vendedores diferentes, um de outro cliente e um orçamento para o Finalizar e faturar).
- **Novidade:** `novidades/2026-12-06-faturar-varios-pedidos/`.

## Pendências

- **Contratos** (3e, com 2a e 3c): medir contratos e ordens 330 nas bases com contratos (bsl2015/xkeysti, pela VPN) antes de decidir uma etapa própria.
- **Aplicativo:** faturar vários pedidos e Finalizar e faturar no aplicativo ficaram fora (decisão 13).
- Post da wiki (revisão de "Pedidos de venda" e do faturar pedido), artefato e pull requests.
