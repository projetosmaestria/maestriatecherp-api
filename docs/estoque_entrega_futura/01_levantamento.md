# Relatório de estoque e entrega futura (TFRM_RelEstoqueEntregaFutura)

Desktop: `_Shared/forms_relatorio/u_relEstoqueEntregaFutura.pas` / `.dfm` e
`RELATORIO/arquivos_de_relatorio/relatorioEstoqueEntregaFutura.fr3` ("Relação de Estoque e Entregas Futuras"), aberto
em Compras > Relatórios Gerenciais > Relatório de Estoque e Entrega Futura, **sem conferir permissão** (a 486.01 está
comentada no menu).

SAX Web: Compra e Estoque > Estoque > Estoque e entrega futura (`purchase/future_delivery_stock`).

- API: `GET /estoque_entrega_futura` e `GET /estoque_entrega_futura/opcoes`;
- código: `controllers/compra/estoque_entrega_futura.js`, `services/estoque/entrega_futura.js` e
  `services/estoque/pedidos_venda.js` (regra dos pedidos de venda a entregar, agora também usada pela Movimentação de
  estoque);
- testes: `test/compra/estoque_entrega_futura.test.js`.

## O que o desktop faz

Filtros: empresa ((TODAS) ou uma), setor, produto, "Filtrar Pedidos em Aberto até" (data, padrão hoje), tipo de
pedido, grupos (lista com "Todos"; pergunta se destaca os grupos de `empresas_grupos`), "Agrupar por Grupo" (marcado),
custo médio (padrão) ou último custo e "Exibir Detalhes A Retirar". O botão Excel não tem código.

Ao imprimir, grava duas tabelas temporárias por usuário:

1. `produto_saldoant` (VENDA_FUTURA = 'S'): estoque = compras − vendas de `mvto_produtos` (QUANTIDADE / FATOR_QTDE)
   até a data, com os movimentos F pela DATA_SAIDA_ENTRADA, filtrando **só a empresa** (nunca o setor); sem setor
   escolhido, grava o primeiro setor da empresa;
2. `nota_saldoant`: pedidos "a retirar" — notas ligadas pelo `cad_nf.PEDIDO` (pedido − faturado, quando ≥ 1) e pedidos
   AP/AI/FP/FI sem nota.

O fr3 lista Código, Descrição, Un, Setor, (1) Estoque Atual, (2) Pedidos A Retirar, (3) Saldo = (1) − (2), Custo médio
ou Últ. custo e Custo Total (saldo × custo), com cabeçalho/rodapé de grupo e, com os detalhes, um sub-relatório por
pedido (Pedido, Situação, Data, Qtde Apurada, Nr. de Notas, Qtde Pedido, Qtde Nota) e as notas (1)(2)(3) no rodapé.

## O que encontramos nas bases (somente leitura)

- Situações em `cad_orca`: EA, AI, AP, FP, FI, BM, RE, CA.
- **Falsos "a retirar" no desktop**: em eletran2015 há 6.655 itens de pedidos FI sem nota ligada pelo `cad_nf.PEDIDO`,
  mas com `QTDE_MOV = QUANTIDADE` (entregues). A última execução do desktop (2024-11, produto 454) mostrou 840 unidades
  "a retirar" em 148 pedidos FI que já tinham sido entregues.
- Pedidos em aberto (AI/AP/FP): dp 87 pedidos (521 itens), gveletro 1, eletran2015 0.
- `empresas_grupos`: 0 linhas em eletran2015 e dp; a tabela não existe em gveletro (o destaque de grupos não é usado).
- `nota_saldoant`: 149 linhas em eletran2015, 0 em dp, não existe em gveletro.

## Decisões do SAX Web

| Assunto | Desktop | SAX Web |
|---|---|---|
| Gravação | `produto_saldoant` e `nota_saldoant` | Só leitura, sem tabelas temporárias |
| Permissão | nenhuma | 051.02 (Produtos nos setores > Relatórios); custos só com a 009.11 |
| A entregar | notas ligadas ao pedido + AP/AI/FP/FI sem nota | Regra oficial do estoque real (`services/estoque/pedidos_venda.js`, a mesma da Movimentação de estoque): AI/AP/FP, APROVADO, MONT_FATUR, QTDE_MOV e QTDE_SEPARADA, devolução (TIPO 5) negativa; só pedidos feitos até a data; tipo de pedido opcional |
| Estoque na data | soma de todo o `mvto_produtos` até a data, por empresa | Estoque atual dos setores (`prod_setor`) menos o líquido dos movimentos depois da data (mesma conta do "saldo no fim do período" da Movimentação de estoque) |
| Setores | só a empresa; sem setor, o primeiro setor da empresa | Setor escolhido (precisa estar liberado, senão 403) ou os liberados da empresa que compõem o estoque atual |
| Produtos | todo produto com movimento | Sem estoque e sem pedido a entregar ficam de fora; "Mostrar": todos, só com pedidos a entregar ou só com saldo negativo |
| Unidade | QUANTIDADE / FATOR_QTDE do movimento | Unidade base ou padrão de saída do produto; custo unitário × fator; custo do saldo = saldo × custo na base |
| Agrupar | por grupo, com totais | Igual (padrão ligado): grupo e descrição, com subtotais; desligado, ordem de descrição |
| Detalhes | sub-relatório por pedido/nota | Pedidos de cada produto: cliente, data, previsão, situação, tipo de pedido, pedida, entregue e a entregar |
| Destaque de grupos (`empresas_grupos`) | pergunta ao imprimir | Não há (tabela vazia ou inexistente nas bases) |
| Excel | botão sem código | PDF (como o fr3), Excel (abas Produtos e, com os detalhes, Pedidos) e CSV |

## Desempenho (dp: 1,36 milhão de movimentos, 285 mil pedidos)

- Somar todo o `mvto_produtos` até a data, como o desktop: 10 a 20 s.
- `prod_setor` + movimentos depois da data com `FORCE INDEX (DATA_MVTO)`: 0,1 s (hoje) a 1,3 s (seis meses atrás).
  Sem a dica o MySQL parte do índice de CANCELADA (618 mil linhas). Base sem o índice (erro 1176): repete sem a dica.
- Pedidos: tabela derivada com os pedidos AI/AP/FP e `/*+ NO_MERGE(abertos) */`: 0,2 a 0,6 s (antes cerca de 6 s). Só
  3 de 25 bases têm índice em `cad_orca.SITUACAO`, por isso sem dica de índice.

Conferência nas bases reais (somente leitura, versão final):

| Base | Filtro | Linhas | Com pedidos | Pedidos | A entregar | Tempo |
|---|---|---|---|---|---|---|
| dp | setores do estoque atual (1, 3, 5, 6, 9, 10, 11) | 3.761 | 441 | 87 | 3.668 | 0,46 s |
| dp | setor 10 em 30/09/2026 | 263 | — | — | — | 0,6 s |
| gveletro | setores do estoque atual | 128 | 1 | 1 | 3 (produto 89) | 0,55 s |
| eletran2015 | setores do estoque atual | 154 | 0 | 0 | 0 | 0,23 s |

O total a entregar do dp (3.668 em 87 pedidos) bate com a soma da regra de pedidos de venda da Movimentação de estoque
nos mesmos setores.
