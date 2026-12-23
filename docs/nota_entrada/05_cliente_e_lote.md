# Nota de entrada: cliente na nota e ações em lote (entrega 5)

Decisões 18 e 19 do [levantamento](01_levantamento.md). Sem mudança de estrutura no banco.

## Como ficou

- **Cliente na nota:** quem decide é a transação (`CLI_FOR`). Com transação de cliente, o campo Fornecedor vira Cliente e aparece a Nota de origem, que traz os itens com o saldo a devolver, o preço, o desconto, os impostos e os lotes da venda.
- **Ações em lote:** CFOP, Origem do CST, Impostos e Ordem de compra, nos itens marcados ou, sem nenhum marcado, em todos.
- **Ratear parcelas:** divide todas as parcelas, na mesma proporção, por plano financeiro, centro de custo, projeto e atividade.
- **Código:** `services/financeiro/nota_entrada_cliente.js` e `faturamento_entrada.js`; no front, `financial/billings/utils/cliente_nota.js` e `acoes_lote_nota.js` (as mesmas no computador e no celular).

| Rota | O que faz |
|---|---|
| `GET /faturamentos/entrada/devolucao/:nota` | Itens da nota de origem com o saldo a devolver, sem gravar |
| `POST /faturamentos` | Campos novos, todos opcionais: `nota_devolvida`, `itens[].item_origem`, `itens[].ordem_compra`, `itens[].item_ordem_compra`, `contas_pagar[].rateio` |

O aplicativo envia `cli_for: 'F'` e não usa os campos novos: para ele nada muda.

## Regras do cliente na nota

| Assunto | Regra |
|---|---|
| Usa a nota de origem | Transação de devolução (tipo D) ou com "Exige nota referenciada" (`REFERENCIAR`) |
| Exige a nota de origem | `REFERENCIAR = 'S'`, salvo quando a transação digita a chave da nota (`DIGITAR_CHAVE_NF`) |
| Nota aceita | De saída, da mesma empresa, não cancelada e do mesmo cliente (na NFC-e e no SAT o cliente pode ser outro). A devolução em série fiscal só devolve nota de série fiscal |
| Quantidade | Até o saldo de cada item. A nota de origem fica travada durante a gravação: duas devoluções ao mesmo tempo não passam do saldo |
| Preço | Travado no da venda, salvo com "Alterar valor na devolução" |
| Impostos | Os da nota de origem, proporcionais à quantidade |
| Lotes | Vêm preenchidos quando o item volta inteiro; na devolução parcial, a pessoa distribui |
| Vendedores | Os da nota de origem vão para a devolução |
| Crédito | `GERA_CREDITO`: crédito ou débito do cliente, um título a receber, ou um título a pagar para o fornecedor vinculado ao cliente |
| Parcelas | Contas a receber, quando a transação gera financeiro. A devolução não tem parcelas |
| Tipo de recebimento | O da parcela ou o padrão do cliente; sem nenhum, a API recusa (422) |
| Exclusão | Desfaz tudo: crédito, títulos, rateio, referência e a marca de devolvida |

## Regras das ações em lote

| Ação | Regra |
|---|---|
| CFOP | Os CFOPs relacionados à transação |
| Origem do CST | Troca só o primeiro número do CST e transforma os impostos calculados em digitados. Pula, e avisa, os itens com impostos do XML, ainda não calculados ou com redução, diferimento e outras regras que a digitação não guarda |
| Impostos | Digita o CST e as alíquotas; "Calcular pela regra" desfaz |
| Ordem de compra | `ORDEM_COMPRA` (15 caracteres) e `ITEM_ORDEM_COMPRA` (só números), usados no XML da NF-e |
| Ratear parcelas | A soma tem de ser o valor da parcela. Exige 115.21 (a pagar) ou 102.33 (a receber) |

Origem do CST e Impostos exigem 033.19, salvo na transação de impostos digitados.

## Diferenças em relação ao desktop e limites

- Item com grade não vem da nota de origem: a devolução dele continua no desktop.
- O CFOP em lote vale nos itens marcados; o desktop troca os itens com a mesma situação de ST.
- `GERA_CREDITO` não tem efeito em nota de fornecedor lançada pela web.
- `cli_for: 'F'` com transação de cliente não é recusado, para não mudar o contrato do aplicativo.
- O rateio é igual para todas as parcelas. Para dividir uma só, use o rateio do título em Contas a pagar ou a receber.

## Demonstração

`demo/dados/nota_entrada_cliente.js`: transações 73 (devolução com crédito), 74 (retorno que exige a nota de origem), 75 (entrada com financeiro) e 76 (venda com impostos), com três notas de saída. Devolução por número de série não foi testada no demo.
