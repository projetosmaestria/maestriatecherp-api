# Nota de entrada: pedido de compra na nota (entrega 2)

Decisões 4 e 5 do [levantamento](01_levantamento.md): escolher um ou mais pedidos do fornecedor, trazer o saldo pendente, baixar ao salvar (com recebimento parcial) e avisar quando o preço é diferente do pedido. Sem mudança de estrutura no banco.

## Como ficou

- **Tela:** botão "Pedido de compra" no bloco de produtos (computador e celular), quando a transação aceita pedido. Depois de escolher o fornecedor, marca um ou mais pedidos e "Trazer para a nota". Itens que não vêm aparecem com o motivo.
- **Consultas:** `GET /faturamentos/entrada/pedidos` (pedidos com algo a receber) e `GET /faturamentos/entrada/pedidos/itens?pedidos=1,2` (cabeçalho e itens), com a permissão 032.01.
- **Gravação:** `POST /faturamentos` aceita `itens[].pedido = { codigo, item }` e `atualizar_situacao_pedido` (`S`/`N`). Sem os campos, nada muda.
- **Código:** `services/compra/pedido_na_nota.js` (regras, consulta, baixa e devolução), usado por `faturamento_entrada.js` e `faturamento_exclusao.js`.

## Regras

| Assunto | Regra |
|---|---|
| Pedidos que aparecem | Aprovado, aprovado parcial ou faturado parcial (`AI`, `AP`, `FP`), do mesmo fornecedor, da empresa da nota ou sem empresa, visível para o usuário |
| Quantidade | Com conferência na transação (`VERIF_SEPAR_PROD = 'S'`): o que foi conferido. Sem conferência: o saldo do pedido |
| Acima do disponível | 422. Com o parâmetro que permite separar acima do pedido (`SEPAR_SUPERIOR_COMPRA`), grava e avisa |
| Lotes e séries | Com conferência, têm de ser os conferidos (422) |
| Preço diferente | Só avisa, a partir de R$ 0,01 no total do item |
| Unidade | Pode ser outra unidade do produto: quantidade e preço são comparados pelo fator |
| Transação | `INTEGRACAO`: `S` não trabalha com pedido; `P` opcional; `O` em transação de compra exige pedido na web (422) e só avisa no aplicativo |
| Situação do pedido | `SITUACAO_PEDIDO` da transação: atualiza, não atualiza ou pergunta (`P`). Vai para `FP` ou `FI`. As quantidades são baixadas sempre |
| Cabeçalho | Setor, centro de custo, plano, projeto, frete e observações do pedido mais recente; forma de pagamento e vencimentos do primeiro pedido que tem forma |
| Duas notas ao mesmo tempo | A leitura do saldo trava os itens do pedido: a segunda nota recebe 422 |
| Exclusão da nota | Devolve o saldo ao pedido, como conferido, e volta a situação. Vale também para nota lançada no desktop |

## Diferenças em relação ao desktop

- O pedido nunca é apagado, mesmo em transação com `EXCLUIR_PEDIDO = 'S'`.
- Produto com grade não vem para a nota na web: a tela informa. Os serviços do pedido vêm desde a [entrega 6](06_servicos.md).
- O campo Vendedor da nota continua sendo o usuário que lança, não o comprador do pedido.
