# Integração API Distribuidor — levantamento do desktop (23/12/2026)

Fontes do desktop (`../newsax`, ramo develop, só consulta): `uIntegracaoDistribuidor.pas`, `uDistribuidor.pas` e
`uFuncoesIntegracoes.pas` (pendências). A API do distribuidor não tem manual conhecido: o formato abaixo vem do código do
desktop. Antes de ligar um distribuidor real, conferir com ele (ver o fim de `decisoes.md`).

## 1. Visão geral
- Portal de vendas do distribuidor, onde integradores (revendas) montam pedidos para o cliente final. O SAX lê os pedidos e
  pode enviar os produtos (nome, situação, preço e estoque).
- Configuração por empresa em `integracao_distribuidor`. No desktop a leitura é por botão, não automática.

## 2. API usada
| Chamada | Uso |
|---|---|
| `POST /auth/getToken` `{username, password, identificador}` | devolve `{erro, retorno: token}`; as outras usam `Authorization: Bearer` |
| `POST /api/getPedidos` `{dados: {data}}` | pedidos de **uma** data: `pedido`, `pedido_itens` (listas por grupo), `pedido_cliente`, `pedido_endereco` |
| `POST /api/cadastroProdutos` `{dados: [produto]}` | cadastro, situação, estoque e preço juntos |

Não há consulta de um pedido pelo número nem lista de formas de pagamento ou de status.

## 3. Tabelas
| Tabela | Banco | Uso |
|---|---|---|
| `integracao_distribuidor` | principal | configuração por empresa |
| `integracao_distribuidor_pagamento` | principal | nova: forma do distribuidor → forma e tipo de recebimento do SAX |
| `pedido_distribuidor` | principal | nova: pedidos lidos, com o conteúdo e a ligação com o pedido do SAX |
| `log_distribuidor` | xlog | nova: chamadas, sem acesso, token nem dados pessoais |
| `pendencias_integracao` (API `DISTRIBUIDOR`) | principal | fila: só `PRODUTO` |
| `produto_distribuidor` | publico | produto à venda por empresa (`ATIVO` S/N) |
| `cad_orca` `APIDISTRIBUIDOR`, `APIDISTRIBUIDOR_ID`, `ID_INTERNA` | principal | pedido importado e o número dele no distribuidor |

## 4. Uso medido numa base de cliente (cópia de testes, só leitura, sem dados pessoais)
- 2 empresas ligadas, entrada como orçamento, código do produto igual ao do SAX, comissão lançada em um produto.
- 1.582 pedidos em cerca de um ano; envio de produtos desligado; nenhuma pendência na fila.
- As formas de pagamento têm os mesmos códigos do SAX. Metade dos vendedores não tem e-mail, e há e-mail repetido.

## 5. Defeitos do desktop (não copiados)
1. O orçamento era regravado a cada leitura, desfazendo o que foi editado no SAX.
2. Só 9 grupos de itens eram conhecidos; os demais eram ignorados, e pedido sem inversor repetia itens.
3. Estoque enviado fixo em 10 e preço sem a tabela escolhida.
4. Pedido sem parcelas; vendedor não encontrado ficava em branco.
5. O endereço do cliente era trocado a cada pedido.
6. Um token novo a cada chamada; senha e token gravados sem cifra.
7. Erro em um pedido parava os demais; a data lida era só a escolhida na tela.
8. Gravar o vínculo de um produto apagava o das outras empresas.

## 6. Permissões
Nova: 1069 - API Distribuidor (.01 Consultar pedidos, .02 Sincronizar pedidos, .03 Enviar produtos, .04 Excluir
pendências). Configuração: 1014 (Integrações) ou 315 (Empresas).
