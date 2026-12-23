# Nota de entrada: complementos (entrega 7)

Entregue em 23/12/2026, pelas decisões 6 e 7 da segunda rodada da nota de entrada.

- **Produto:** complemento e observações, digitados na nota. O complemento vem do pedido de compra.
- **Parcelas:** histórico de cada parcela ou de todas.
- **IBS/CBS digitado:** no produto, nos itens marcados e no serviço.
- **Diferenças:** comparação dos impostos do XML com os da regra fiscal, item a item.
- **Rateio:** a nota sugere o rateio do pedido de compra.

Não há script de banco: as colunas e tabelas são as do desktop.

## API

| Rota | Mudança |
|---|---|
| `POST /faturamentos` | `itens[]` aceita `complemento`, `observacoes` e `ibscbs`; `servicos[].tributos` aceita `ibscbs`; o `historico` da parcela vale também no contas a receber |
| `POST /fiscal/impostos` | `produtos[].ibscbs` e `servicos[].tributos.ibscbs`, no mesmo formato |
| `GET /fiscal/impostos/ibscbs` | Nova: CSTs e classificações tributárias para digitar |
| `POST /faturamentos/entrada/xml/diferencas` | Nova: impostos do XML e da regra, item a item (032.01) |
| `GET /faturamentos/entrada/pedidos/itens` | Devolve `itens[].complemento` e `rateio` |
| `POST /faturamentos/entrada/xml` | Devolve `pedido_rateio` |

Formato do `ibscbs`:

```json
{ "cst": "000", "classificacao": "000001",
  "ibs_estadual": { "aliquota": 0.1, "reducao": 0, "diferimento": 0, "devolucao": "N" },
  "ibs_municipal": { "aliquota": 0 }, "cbs": { "aliquota": 0.9 },
  "regular": { "cst": "000", "classificacao": "000001", "ibs_estadual": 0.1, "ibs_municipal": 0, "cbs": 0.9 } }
```

O aplicativo não envia os campos novos: para ele nada muda.

## Regras

| Assunto | Regra |
|---|---|
| Complemento | Até 255 caracteres, em `mvto_produtos.COMPLEMENTO` |
| Observações do item | Até 2.000 caracteres, em `obs_mvto_prod` com `TIPO = 'F'`. Se outro movimento já usa o registro, ele não é trocado e a nota avisa |
| Histórico da parcela | Começa com a chave Pix do fornecedor. Trocar a chave troca também dentro do texto digitado; trocar o fornecedor descarta o texto |
| IBS/CBS digitado | Substitui a regra só no IBS/CBS; a base continua a do cálculo. Exige 033.19, salvo na transação de impostos digitados |
| Conferência do IBS/CBS | O CST precisa ser aceito, a classificação precisa ser dele, e algumas classificações exigem a tributação regular. Percentuais de 0 a 100, com 2 casas |
| Item do XML | O IBS/CBS digitado vale no lugar do que veio no XML; os outros impostos continuam os do XML |
| Diferenças | Só consulta. Item com produto ainda não cadastrado fica de fora |
| Rateio sugerido | Soma as linhas iguais do rateio dos pedidos e usa a proporção em todas as parcelas da nota. Parcelas ou pedidos com divisões diferentes viram a média, e a tela avisa |
| Quando não sugere | Sem 115.21 (pagar) ou 102.33 (receber), ou com rateio já informado na nota: a tela só avisa |

## Diferenças do desktop

- No desktop, o IBS/CBS digitado no serviço não chega ao banco. Aqui ele é gravado.
- O desktop copia o complemento de NF-e do cadastro do produto ao incluir o item. Aqui o complemento vem só do pedido ou da digitação.

## Código

- **API:** `services/fiscal/tributacao/ibscbs_digitado.js`, `services/financeiro/nota_entrada_textos.js`, `services/compra/xml_nota/diferencas.js` e `rateioSugerido` em `services/compra/pedido_na_nota.js`.
- **Front:** `financial/billings/utils/ibscbs_nota.js`, `textos_nota.js` e `diferencas_xml_nota.js`, os mesmos no computador e no celular.

## Demonstração

`demo/dados/nota_entrada_complementos.js`: pedido NP-5230 da Norte Paraná, com complemento nos itens e rateio de 70% e 30%.
