# Separar estoque da ordem de produção (424.05)

Levantamento e decisões aprovadas em 22/12/2026. Desktop: `PCP/u_separacaoestoqueppcp.pas`, aberto por
`ppSepararEstoqueClick` em `PCP/u_consultaOrdemProducao.pas`. Código: `services/ppcp/separacao_estoque.js` (regras),
`services/estoque/lotes.js::reservarProducao` (gravação) e `sqlReservaProducoes` (o que está reservado).

Sem mudança no banco. A separação fica em `lotes_series_orca`, como no desktop: `LIG_ID_PRODUCAO` = ordem, `ORCAMENTO` = 0,
`SEQUENCIA` = `ajuste_empenho.ITEM` e `QTDE_SEPARADA`. Não mexe em saldo.

## Erros do desktop que não foram copiados

1. Ao reabrir a janela, a separação era procurada pelo código no campo do pedido (`ORCAMENTO`), não aparecia, e gravar
   de novo a perdia.
2. A reserva não era descontada de ninguém: duas ordens podiam separar o mesmo lote.
3. Sem transação, e agrupando por produto: dois itens do mesmo produto se misturavam.

## Decisões

| # | Decisão | Regra |
|---|---|---|
| 1 | Fazer agora | Sim, como melhoria interna |
| 2 | Onde | Mais ações > Separar estoque, só para ordem aberta (encerrada: 409) |
| 3 | O que aparece | Só componentes que controlam lote/série |
| 4 | Setor | O de cada componente no empenho; o usuário precisa ter acesso a ele |
| 5 | Quantidade | Pode ser parcial; acima do previsto só com `SEPAR_SUPERIOR` = Sim |
| 6 | Reserva | Real: não fica disponível para outras ordens nem para a separação de pedidos |
| 7 | Sem saldo disponível | Gravação recusada, sem opção de prosseguir |
| 8 | Uso | Primeira sugestão no ajuste de empenho e no encerramento; o que faltar segue FIFO |
| 9 | Desfazer | "Limpar separação"; com lote separado, os componentes da ordem ficam travados |
| 10 | Leitor de código de barras | Fora desta entrega |
| 11 | Registro | Histórico da ordem, wiki, novidade e exemplo no demo |

## Alcance da reserva

- Descontam a reserva: outra separação de ordem, a separação de pedidos pela API, o ajuste de empenho e o encerramento de
  outra ordem (a escolha automática pula o lote; o lote escolhido à mão é recusado com 422 e o número da ordem).
- Não descontam: SAX desktop, nota de saída, acerto e transferência de estoque. Se o lote sair por um desses caminhos, a
  sugestão usa só o que ainda tem saldo.
- Ao separar para a ordem, o que já está separado em pedidos de venda também é descontado. No encerramento não é, como já era.
- Com separação, o setor do componente não muda no ajuste de empenho (409): a reserva é do setor.
- O encerramento apaga a separação; o estorno do encerramento não a recria.
