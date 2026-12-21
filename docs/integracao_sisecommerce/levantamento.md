# Integração SIS eCommerce — levantamento do desktop (19/12/2026)

Fontes do desktop (`../newsax`, ramo develop): `Forms And Units/_Shared/integracoes/SISeCommerce/`
(`uIntegracaoSISeCommerce.pas`, tela de parâmetros e de produto), `uFuncoesIntegracoes.pas` (pendências),
`u_IntegracaoSAXWeb.pas` (envio da fila) e `ServiceIntegracao/uPrincipal.pas` (serviço que importa os pedidos).

## 1. Visão geral
- A SIS eCommerce é uma plataforma de loja virtual com canais de venda (loja própria e marketplaces). O SAX lê os
  pedidos e orçamentos e envia o estoque e o preço dos produtos ligados. **Não há retorno** de situação, nota fiscal ou
  rastreio para a loja (o desktop nunca enviou).
- Configuração por empresa em `integracao_sisecommerce` (endereço da API, apelido da loja, token, status dos pedidos e
  dos orçamentos, vendedor, tipo de recebimento e tabela de preço padrão, setores do estoque, opções de importação).
- Acesso: `Authorization: Basic base64(APELIDO_LOJA:TOKEN)`.

## 2. API da SIS eCommerce usada pelo desktop
| Chamada | Uso |
|---|---|
| `GET {URL}/pedidos?status=<código>&pagina=N` | lista paginada (`{ pedidos: [...] }`), lida até uma página vazia; primeiro o status dos orçamentos, depois o dos pedidos; sem filtro de data (o mesmo pedido volta a cada leitura) |
| `PUT {URL}/produtos/{id_sku}` com `{"produtos":[{"id_sku":N,"qtd":Q}]}` | estoque (inteiro, negativo vira 0) |
| `PUT {URL}/produtos/{id_sku}` com `{"produtos":[{"id_sku":N,"preco":P}]}` | preço da tabela de preço do produto (promoção só quando não tinha validade) |

Campos do pedido lidos: `id`, `data`, `status_codigo`, `canal_venda_id`/`canal_venda_nome`, `marketplace_codigo_venda`,
`codigo_cupom`, `codigo_vale_compra`, `totais { subtotal, descontos, envio, total }`, `cliente { nome, sobrenome,
apelido, cpf, cnpj, rg, email, telefone }`, `endereco_entrega`, `itens [{ id, id_sku, sku, nome, qtd, valor_unitario,
valor_total }]`, `envio { forma_de_envio_id, forma_de_envio_nome }`. O pagamento (`pagamento.forma_de_pagamento_id`)
não era lido: o de-para por `tip_rece.SISECOMMERCE_ID` está comentado.

## 3. Tabelas
| Tabela | Banco | Uso |
|---|---|---|
| `integracao_sisecommerce` | principal | configuração por empresa |
| `integracao_sisecommerce_setor_est` | principal | setores somados no estoque enviado |
| `vendedores_sax_sisecommerce` | principal | cupom → vendedor |
| `pendencias_integracao` (API `SISECOMMERCE`) | principal | fila: `ESTOQUE_PRODUTO` (prioridade 2) e `PRECO_PRODUTO` (prioridade 1), `ID_OBJETO` = produto, `VALOR` vazio |
| `produto_sisecommerce_ids` / `_filial` | publico | códigos da loja do produto e "integrar" + prazo adicional por empresa |
| `grade_sisecommerce_*`, `padronizado_sisecommerce_ids` | publico | o mesmo para grades e padronizados |
| `fornecedor_marketplaces_ids` (MARKETPLACE `SISECOMMERCE`) | publico | canal de venda → intermediador, com `FILIAL_SISECOMMERCE_ID` e `CENTRO_CUSTO_SISECOMMERCE_ID` |
| `cad_forn.SISECOMMERCE_ID` | publico | forma de envio → transportadora |
| `cad_orca.SISECOMMERCE`, `EMPRESA_SISECOMMERCE_ID`, `ID_INTERNA` | principal | pedido importado (número da loja em `ID_INTERNA`) |

Revisão do banco em 19/12/2026: engepad e demo locais sem dados da integração; nas 121 bases do servidor de testes
192.168.100.241 nenhuma tem linhas em `integracao_sisecommerce` nem pedidos `SISECOMMERCE = 'S'` (nada de repetidos ou
órfãos a tratar).

## 4. Defeitos do desktop (não copiados)
1. Cálculo "Estoque atual" caía na fórmula customizada (`else if` repetido).
2. Produto sem vínculo enviava `id_sku` 0.
3. Resposta "cadastrado na plataforma" era tratada como sucesso.
4. Promoção com validade nunca era enviada (só a sem validade).
5. Vendedor só pelo cupom; a lista de cupons não separava por empresa.
6. Endereço do cadastro do cliente sobrescrito pelo de entrega.
7. Tipo de recebimento fixo e uma parcela só (de-para de pagamento comentado).
8. IPI do padronizado somado errado no preço dos itens.
9. Canal sem filial gravava o pedido na filial 0.
10. Colunas sem uso: FTP, características, `TABELA_PRECO_PEDIDO_ID`, `INTEGRA_TRANSPORTADORA_ESTADO`,
    `ATUALIZA_PEDIDO_ENVIADO_FATURAR`, `TABELA_PRECO_ID`; `PRAZO_ADICIONAL` gravado mas nunca enviado.

## 5. Permissões do desktop
- 433.71 Sincronizar Dados SISeCommerce, 433.72 Sincronizar Pedidos SISeCommerce, 433.73 Excluir Pendências
  SISeCommerce. Tela de parâmetros: 1014 (Integrações) ou 315 (Empresas).
