# Aprovação de orçamentos de compra (aplicativo)

Endpoints em `routes/compra/orcamentos_compra.js` (controller `controllers/compra/orcamento_compra.js`).
Tabelas do SAX desktop, sem alteração de estrutura: `cad_comp` (cabeçalho), `pro_comp` (itens, `ORDEM` =
`cad_comp.CODIGO`), `par_comp` (parcelas), `observacao_compras` (observações adicionais).

## Permissões (027 - Orçamentos, aba Venda e Faturamento > Compra)

| Código | Função | Uso |
|---|---|---|
| 027.01 | Consultar | listar e abrir orçamentos |
| 027.10 | Aprovar | `POST /:id/aprovar` |
| 027.07 | Reprovar | `POST /:id/reprovar` |

Sem a permissão: 403 com o caminho da liberação em `message`. A listagem e a leitura devolvem
`permissoes: { aprovar, reprovar }` do usuário, para o aplicativo confirmar antes de chamar.

## Situações (`cad_comp.SITUACAO`)

EA em aberto · AI aprovado (integral) · AP aprovado parcial · FP faturado parcial · FI finalizado · BM baixado ·
RE reprovado · CA cancelado.

## `GET /orcamentos_compra`

Parâmetros: `situacao` (padrão `EA`), `filial`, `texto` (fornecedor, comprador ou número), `offset`, `limit` (até 100).
Ordem: mais antigos primeiro. Cada registro: `codigo`, `filial`, `empresa`, `data_cadastro`, `dias_em_aberto`,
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

Só orçamento em aberto (EA); senão 409. Numa transação, grava o mesmo que o SAX desktop:

- aprovar: `SITUACAO = 'AI'`, `DATA_PEDIDO` = hoje, `DATA_APROVACAO` = agora, `USUARIO_APROVACAO_ID` = usuário;
- reprovar (corpo `{ "motivo": "..." }`, obrigatório, até 500 caracteres): `SITUACAO = 'RE'`, `DATA_APROVACAO`,
  `USUARIO_APROVACAO_ID`.

Acrescenta uma observação em `observacao_compras` ("Aprovado pelo aplicativo." / "Reprovado pelo aplicativo:
motivo") e grava a auditoria (`cad_comp`, visível em Parâmetros > Log de usuário).
