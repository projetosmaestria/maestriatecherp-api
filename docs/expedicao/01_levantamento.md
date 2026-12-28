# Expedição, mapa de carga e lote de pedidos: ações que faltavam

Levantamento e decisões de 24/12/2026. Fonte: SAX desktop (`../newsax`, ramo develop): `Expedicoes.pas`, `MapaCarga.pas`,
`LotesPedVenda.pas`, `u_separarCaixas.pas`, `uSeparacaoExpedicao.pas`, `uSeparacaoLotesPed.pas` e `uFrmEnderecoLotesPedido.pas`.

## Uso nas bases do servidor de testes (128 bases, só leitura)

| Recurso | Uso encontrado |
|---|---|
| Parâmetro "Separar as caixas antes da entrega" | Ligado em nenhuma base |
| Caixas da separação (`caixa_separacao`) | Só em duas bases de demonstração |
| Volumes da expedição (`expedicoes_volumes`) | 3 linhas em uma base |
| Volumes separados do lote (`lote_separacao_volumes`) | Nenhuma |
| Endereços do lote (WMS do desktop) | Nenhum |
| Expedições / mapas de carga / lotes de pedidos | Em 18, 6 e 17 bases |

## Defeitos do desktop

- "Separar caixas" do mapa de carga grava na expedição de mesmo número, e o mapa nunca fica separado: com o parâmetro ligado, a entrega do mapa ficava bloqueada para sempre.
- A expedição sem nenhuma caixa também ficava bloqueada, porque não há o que separar.
- "Separar volumes" da expedição soma a quantidade nos pedidos do lote de mesmo número.
- "Separar produtos" do lote soma o total acumulado a cada leitura, e não o que foi lido.
- As gravações dessas telas não usam transação.

## Decisões aprovadas em 24/12/2026

| Nº | Decisão | Situação |
|---|---|---|
| 1 | Canhotos: PDF com os canhotos de todas as notas da expedição, vários por página, com os dados do canhoto do DANFE (356.05) | Feito na etapa 1 |
| 2 | Recuperar XML: a recuperação do Gerenciador de faturamentos para todas as notas, com o resultado de cada uma (033.20) | Feito na etapa 1 |
| 3 | Separar caixas na expedição: leitor, digitação, "marcar todas" e totais (356.07) | Não iniciado, à espera de confirmação pelo uso |
| 4 | Com o parâmetro ligado, a entrega é liberada, com aviso, quando nenhuma nota tem caixa | Feito na etapa 1 |
| 5 | Separar caixas no mapa: não migrar e tirar o bloqueio da entrega na web | Feito na etapa 1 |
| 6 | Separar volumes: conferência por volume, sem alterar pedidos, recusando leitura acima da quantidade (356.07) | Não iniciado, à espera de confirmação pelo uso |
| 7 | Separar produtos do lote: leitor e digitação, do pedido mais antigo ao mais novo, somando só o lido (331.08) | Não iniciado, à espera de confirmação pelo uso |
| 8 | Endereços do lote (consulta e relatório) | Não se aplica |
| 9 | `SEPARACAO_LOTE_PEDIDO` e `SEPARAR_LOTE_PEDIDO_CONFIRMADO` no catálogo de parâmetros | Acompanha o item 7 |
| 10 | Nenhuma tabela nova; a exclusão da expedição apaga antes os volumes separados | Feito na etapa 1 |
| 11 | Histórico, filiais liberadas, celular, novidade e wiki em todas | Wiki depois do envio |

## Etapa 1

- `GET /expedicoes/:id/canhotos` (356.05): notas não canceladas, na ordem de entrega. Na NF-e e na NFC-e a série é a fiscal (`series.SERIE`, 3 dígitos); nas outras, o nome da série.
- Recuperar XML não tem rota nova: a tela chama `POST /faturamentos/:id/recuperar_xml` uma nota por vez. Fechar a janela para depois da nota em andamento.
- Entrega: `consulta.caixasDa` liga a caixa ao pedido (`caixa_separacao.ORCAMENTO`) e o pedido à nota (`pedidos_nf`, só venda). Pendente é a caixa com `QTDE_SEPARADA` menor que 1.
- O texto do parâmetro "Separar as caixas antes da entrega" foi revisto no catálogo.
