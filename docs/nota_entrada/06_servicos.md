# Nota de entrada: serviços (entrega 6)

Decisões 1 a 5 de 23/12/2026. Sem mudança de estrutura no banco e sem permissão nova.

## Como ficou

- **Serviços na nota:** o quadro Serviços aparece quando a transação aceita serviço (`SERVICOS = 'S'`). A nota pode ter produtos, serviços ou os dois.
- **Impostos:** ISS, PIS, COFINS, CSLL, INSS, IRRF e IBS/CBS saem do mesmo cálculo da nota de saída.
- **Retenções:** o imposto retido só sai do total e das parcelas quando a pessoa marca.
- **Pedido de compra:** os serviços do pedido vêm com os produtos, em parte ou inteiros, e recebem a baixa.
- **Código:** `services/financeiro/nota_entrada_servicos.js`, `faturamento_entrada.js` e `services/compra/pedido_na_nota.js`; no front, `financial/billings/utils/servicos_nota.js` (o mesmo no computador e no celular).

| Rota | Mudança |
|---|---|
| `POST /faturamentos` | Campos opcionais `servicos[]` e `retencoes`; a resposta traz `servicos_gravados` |
| `GET /faturamentos/entrada/pedidos` | Inclui pedidos só com serviços a receber e devolve `servicos_a_receber` |
| `GET /faturamentos/entrada/pedidos/itens` | Devolve `servicos[]`, com o disponível ou o motivo de não vir |
| `POST /fiscal/impostos` | Aceita `servico.valores` (`inss` e `irrf` digitados, em reais) |

O aplicativo não envia os campos novos: para ele nada muda.

## Regras

| Assunto | Regra |
|---|---|
| Quem aceita | Só nota de fornecedor, em transação que aceita serviço |
| Quantidade, preço e desconto | Até 2 casas, como as colunas de `mvto_servicos` |
| Total do serviço | `mvto_servicos.TOTAL` é o bruto e o desconto fica em `VALOR_DESCONTO`, como no desktop |
| CFOP | Opcional; 4 dígitos começando com 1, 2 ou 3 |
| Impostos digitados | ISS e PIS/COFINS/CSLL exigem 033.19, salvo na transação de impostos digitados |
| INSS e IRRF | Digitados na nota, em reais. Sem o valor, vale a alíquota de `parametros.INSS` e `parametros.IRRF` |
| Descontar a CSLL | Desconta o PIS, a COFINS e a CSLL retidos, como no desktop |
| Natureza da base de crédito | Só é pedida com `INFORMAR_NATU_BASE_CREDITO_SPED = 'S'`; nas outras, vale a da transação ou 13 |
| Parcelas | Seguem `TOTAL_NF` da transação: tudo, só produtos ou só serviços. Soma diferente só avisa |
| Pedido de compra | Mesmo fornecedor e empresa, serviço aprovado e quantidade até o saldo. Preço diferente só avisa |
| Exclusão | Apaga os serviços e o IBS/CBS deles e devolve o saldo e a situação do pedido |

## Limites

- O IBS/CBS do serviço passou a ser digitado na [entrega 7](07_complementos.md).
- O XML da NFS-e entrou na [entrega 8](08_xml_nfse.md).
- A nota não muda o custo do cadastro do serviço, como no desktop.

## Demonstração

`demo/dados/nota_entrada_servicos.js`: transações 77 (só serviços, com natureza do crédito) e 78 (produtos e serviços), com dois pedidos de compra da Fixapro.
