# Orçamentos de compra (aplicativo e SAX Web)

Endpoints em `routes/compra/orcamentos_compra.js` (controller `controllers/compra/orcamento_compra.js`).
Tabelas do SAX desktop, sem alteração de estrutura: `cad_comp` (cabeçalho), `pro_comp` (itens, `ORDEM` =
`cad_comp.CODIGO`), `par_comp` (parcelas), `observacao_compras` (observações adicionais).

## Permissões (027 - Orçamentos, aba Venda e Faturamento > Compra)

| Código | Função | Uso |
|---|---|---|
| 027.01 | Consultar | listar e abrir orçamentos |
| 027.02 | Novo | `POST /` (SAX Web) |
| 027.03 | Alterar | `PUT /:id` (SAX Web, só em aberto) |
| 027.05 | Relatórios | exportação da listagem do SAX Web |
| 027.10 | Aprovar | `POST /:id/aprovar` |
| 027.07 | Reprovar | `POST /:id/reprovar` |

Sem a permissão: 403 com o caminho da liberação em `message`. A listagem e a leitura devolvem
`permissoes: { aprovar, reprovar }` do usuário, para o aplicativo confirmar antes de chamar.

## Situações (`cad_comp.SITUACAO`)

EA em aberto · AI aprovado (integral) · AP aprovado parcial · FP faturado parcial · FI finalizado · BM baixado ·
RE reprovado · CA cancelado.

## `GET /orcamentos_compra`

Parâmetros: `situacao` (padrão `EA`; lista `EA,AI` ou `todas`), `aprovacao` (`pendente` = ainda sem aprovação, usado na lista de aprovação do aplicativo; `aprovado` = já aprovados), `filial`, `fornecedor`, `comprador`, `data_inicio`/`data_fim`
(cadastro), `texto` (fornecedor, comprador, número ou pedido do fornecedor), `ordem` (JSON `[{campo, ordem}]`), `offset`,
`limit` (até 100; `-1` = todos, para exportação). Sem `ordem`: mais antigos primeiro. Devolve também `valor_total`. Cada registro: `codigo`, `filial`, `empresa`, `data_cadastro`, `dias_em_aberto`,
`fornecedor_*`, `comprador_*`, `itens`, `total_produtos`, `total_geral`.

## `GET /orcamentos_compra/:id`

Cabeçalho (fornecedor com documento, cidade e telefones; comprador; solicitante; previsão de entrega; forma de
pagamento; totais), `parcelas`, `observacoes` e `observacoes_adicionais`, e `itens`:

```json
{
  "produto_codigo": 2912, "descricao": "BITS PHILIPS 1/4 PH1X50", "unidade": "UND",
  "quantidade": 30, "unitario": 5.7843, "desconto": 0, "total": 173.53,
  "ultima_compra": { "data": "2026-08-17", "fornecedor_nome": "MANDACARU FERRAGENS", "numero_nf": "21425",
                     "quantidade": 43, "unitario": 21, "total": 903, "dias": 72,
                     "variacao_preco": -72.5, "fornecedor_diferente": true },
  "compras_anteriores": [ { "data": "...", "fornecedor_nome": "...", "quantidade": 50, "unitario": 4.5942, "...": "..." } ],
  "giro": { "dias": 180, "compras": 4, "intervalo_medio": 30, "dias_desde_ultima": 72, "ritmo": "mais_espacado",
            "quantidade_media": 33.3, "variacao_quantidade": -9.9, "quantidades": [10, 30, 50, 43],
            "saidas": 9, "estoque_atual": 156 }
}
```

- **Compras** = notas fiscais de entrada de fornecedores (`cad_nf` + `mvto_produtos` tipo F, transação de
  entrada, `CLI_FOR = 'F'`, nota não cancelada), pela data de emissão. É a mesma base do relatório de análise
  que o cliente usava para aprovar manualmente. `ultima_compra` é a mais recente; `compras_anteriores`, as 5
  anteriores a ela.
- **Giro** (últimos 180 dias): número de compras, intervalo médio entre elas, dias desde a última até hoje,
  `ritmo` (`mais_cedo` se os dias desde a última forem menos de 80% do intervalo médio, `mais_espacado` acima de
  120%, senão `normal`), quantidade média por compra e variação da quantidade deste pedido, quantidades
  compradas em ordem, `saidas` (notas de saída, requisições e baixas — tipos F, Q e B; transferências entre
  setores ficam de fora) e `estoque_atual` (soma de `prod_setor`).
- `variacao_preco` = (preço deste pedido − preço da última compra) / preço da última compra, em %.

## `POST /orcamentos_compra/:id/aprovar` e `/reprovar`

Só orçamento em aberto (EA); senão 409. Numa transação, grava o mesmo que o SAX desktop (`uAprovarOrdemCompra.pas`):

- aprovar (027.10): o orçamento **continua em aberto** (`SITUACAO = 'EA'`) e ganha `DATA_APROVACAO` = agora e
  `USUARIO_APROVACAO_ID` = usuário (não grava `DATA_PEDIDO` nem AI). Já aprovado (EA com `DATA_APROVACAO`) responde 409.
  Para virar pedido, o comprador usa o **Finalizar** (`POST /:id/finalizar`, exige EA com `DATA_APROVACAO`), que grava AI/AP e a
  data do pedido, como o desktop;
- reprovar (027.07, corpo `{ "motivo": "..." }`, obrigatório, até 500 caracteres): `SITUACAO = 'RE'`, `DATA_APROVACAO`,
  `USUARIO_APROVACAO_ID` (vale também para um EA já aprovado, como no desktop).

Corpo opcional `origem`: `'web'` (SAX Web) ou `'app'` (aplicativo, o padrão). Acrescenta ao histórico do orçamento
(`observacao_compras`, que não sai impresso — diferente de `cad_comp.OBSERVACOES`) "Aprovado por <nome> pelo SAX Web|aplicativo
em dd/mm/aaaa hh:mm." ou "Reprovado por <nome> pelo SAX Web|aplicativo em dd/mm/aaaa hh:mm. Motivo: <motivo>" (até 600
caracteres) e grava a auditoria (`cad_comp`, visível em Parâmetros > Log de usuário).

Depois de gravar, avisa o comprador do orçamento no sino (`notificacao.criar`, tipo `COMPRA`, link
`purchase/purchase_quotes/view/N`, registro `cad_comp`/N); a falha do aviso não desfaz a decisão. Não avisa quando o comprador é
quem decidiu, está zerado, não existe, está inativo ou bloqueado (só registra no log do servidor). O e-mail ao comprador
(parâmetros da empresa `ENVIA_EMAIL_APROVA_PED_COMPRA`/`ENVIA_STATUS_ORDEM_COMPRA`) hoje só é enviado pelo desktop.

Resposta: `{ message, codigo, situacao: 'EA' | 'RE', data_aprovacao }`.

## Cadastro pelo SAX Web (Compras > Orçamentos)

- `GET /padroes`: empresa, setor, centro de custo e tipo de pagamento do último orçamento do usuário; o usuário como comprador.
- `GET /produto/:codigo?fornecedor=`: unidades (padrão de entrada primeiro), custos, estoque, última compra e última compra do fornecedor.
- `POST /` e `PUT /:id` (só EA; 409 depois): `filial, fornecedor, comprador, solicitante, setor, centro_custo (DEPART), status,
  data_recebimento, contato, numero_pedido_fornecedor, tipo_frete (S/F/C/T), valor_frete, outras_despesas, forma_pagamento,
  primeiro_pgto, intervalo_pgto, tipo_recebimento, observacoes, itens[{ produto, item_unidade, quantidade, unitario, desconto,
  complemento }], parcelas[{ vencimento, valor }]`. 422 com `erros`.
- Totais calculados pela API como o desktop: produtos = Σ qtde × unitário; `DESC_PROD` = Σ descontos; total = produtos − descontos
  + frete + outras despesas. Frete rateado nos itens (`pro_comp.FRETE`). Parcelas precisam somar o total.
- Itens e parcelas são regravados na alteração. Campos fiscais do item (CST/regra de IPI, CST) copiados da última compra do
  produto. Produtos com grade são recusados (lançar pelo desktop). Textos convertidos para latin1 (travessão vira hífen etc.).
- Auditoria em `cad_comp` com rótulos da tela (inclusive produtos e parcelas resumidos).
