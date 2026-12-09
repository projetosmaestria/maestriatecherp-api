# Faturamento de saída, etapa 1: faturar pedido de venda

- **Data:** levantamento e aprovação em 05/12/2026.
- **Pedido:** "pode começar o levantamento, sem chamado" e, na aprovação, "faça tudo como o recomendado. Das perguntas a letra C é sim, tem cliente que usa e a D é as que a integração já está no saxweb".
- **Fontes:** desktop `../newsax` (ramo develop): `Forms And Units/VENDAS/FuncoesVendas.pas` (`Faturar`, l. 1785-10808), `VENDAS/uPedidoUtils.pas` (`validarParaFaturamento`, `Faturar`), `VENDAS/uClienteUtils.pas` (`BloqueiaVenda`, `LiberaVenda`), `_Shared/DADOS.pas` (exclusão do faturamento, l. 16712-16990) e `Resources/Permissoes/PERMISSOES.xml`. Base de testes consultada só para leitura.
- **Etapa anterior:** etapa 0 (tributos gravados pela API: `tributacao/nota.gravarTributos`), PR api #58.

## Resumo

O pedido de venda (tipos 1 a 3) é faturado pela API em `POST /pedidos_venda/:id/faturar`, com prévia em `GET /pedidos_venda/:id/faturar`. A gravação é uma transação só: nota (`cad_nf`), vendedores (`vend_nf`), produtos pela rotina única de estoque, serviços, tributos, títulos a receber (com o responsável financeiro), vínculos com o pedido, quantidades e situação do pedido, datas de compra do cliente e auditoria. As comissões são geradas logo depois, pelo motor de comissões. A exclusão do faturamento (que já existia) passou a devolver ao pedido o que a nota levou.

## Como o desktop fatura

- **Caminho:** `validarParaFaturamento` (crédito e liberação) → `TPedidoUtils.Faturar` (019.16, situação, fulfillment, janela "Dados adicionais para o faturamento": empresa, transação, série, número, plano) → `FaturarPedido` → `Faturar` (`FuncoesVendas.pas`).
- **Gravações:** `cad_nf`, `mvto_produtos`, `mvto_servicos`, `mvto_tributos`, `prod_setor` e lotes, `ct_receb` a partir de `par_orca`, `vend_nf`, `comis_nf`, `pedidos_nf`, `itens_ped_fatur`, `lotes_series_ped_fatur`, quantidades do item do pedido (`QTDE_MOV`, `QTDE_FATURADA`, `QTDE_SEPARADA`), situação FP/FI, primeira e última compra do cliente e pendências de integrações. Depois, na mesma rotina: transmissão, impressões, boletos, e-mail e WhatsApp.
- **Defeitos encontrados:** grava sem transação (erro no meio deixa a nota com `ERRO_GRAV='S'` e o que já foi gravado); número escolhido sem trava e nota relida com `ORDER BY CODIGO DESC`; todas as parcelas do pedido marcadas como faturadas mesmo no parcial; faturar vários pedidos juntos falha (parâmetro do SQL com nome trocado); formulários abertos no meio da gravação; SQL montado por concatenação.
- **Base de testes (saídas de 2025-2026):** 3.377 notas de saída, 1.438 de pedido; 17 notas juntam mais de um pedido; 322 pedidos faturados em mais de uma nota (parcial é comum). `itens_ped_fatur` é a fonte confiável do já faturado: `pro_orca.QTDE_MOV` bate 100% com ela, `QTDE_FATURADA` diverge em 2.480 itens. Série e número repetidos: só 4 grupos, todos em séries com `REPETIR='SIM'`.

## Decisões aprovadas (05/12/2026)

1. **Escopo:** um pedido por vez (tipos 1 a 3), produtos e serviços. Fatura o saldo de cada item (quantidade − movimentada); com a transação que confere a separação (`VERIF_SEPAR_PROD`), a quantidade separada; o usuário pode faturar menos (parcial). Ficam para depois: vários pedidos numa nota (etapa 3), contrato, multifaturamento, divisão percentual, faturar pelo recebimento e permuta.
2. **Código:** núcleo comum extraído da nota de entrada (`services/financeiro/nota_nucleo.js`: data local, numeração pela série, gravação do item); a saída do pedido em `services/vendas/faturar_pedido/`.
3. **Tudo ou nada:** uma transação para nota, itens, estoque, tributos, títulos, vínculos e situação do pedido. `ERRO_GRAV` gravado como `N`. Comissões, transmissão e integrações ficam depois da gravação (falha nas comissões vira aviso: gerar pelo Gerador de comissões).
4. **Numeração:** série travada (`FOR UPDATE`) e `NUM_AUTO`: 0 automático, 1 código do pedido, 2 sugerido e editável, 3 digitado (não atualiza a série). Número repetido: 409, salvo série com `REPETIR='SIM'`. Sem índice único no banco nesta etapa.
5. **Impostos:** `RECALC_TRIBUTOS` da empresa: `S` recalcula pelas regras; `N` usa os CSTs e alíquotas do item do pedido como impostos digitados no mesmo `gravarTributos` (item sem CST no pedido segue a regra).
6. **Validações (422 com todos os problemas):** tipo e situação do pedido (AI, AP, FP), pedido fulfillment, transação de venda ativa e liberada ao vendedor, tipo de pessoa da transação × cliente, série da empresa, plano financeiro existente e ativo, quantidade dentro do que falta, item em permuta, produto bloqueado para recálculo, valor zero (`FATURAR_ITENS_VALOR_ZERO`), setor obrigatório quando movimenta estoque, parcelas no pedido quando gera financeiro. Estoque disponível (`ESTOQUE_ZERADO`) e lotes conferidos pela rotina única de estoque na gravação.
7. **Crédito e liberação (opção a):** a conferência de bloqueio do desktop foi levada para a API (`services/vendas/bloqueio_venda/conferencia.js`): cliente bloqueado/inativo, cheques, desconto máximo, dias sem comprar, atraso, limite de crédito, SERASA, sucata, exceções de liberação por item e o bloqueio por rede/grupo, na etapa "Finalizar pedido" dos parâmetros de bloqueio. Bloqueado: 409 com os motivos; quem tem 017.21 (ou é supervisor) libera mandando `liberar_credito`, registrado na auditoria. Item em permuta não tem liberação.
8. **Contas a receber:** vencimentos e tipo de recebimento das parcelas do pedido; total diferente das parcelas → parcelas refeitas pela `COBRANCA_FRETE` da empresa, centavos na última; vencimento empurrado com `RECALC_VENCTO` + `ATUALIZAR_VENCIMENTO_PARCELAS`; documento `<série>-<número com 9 dígitos>/<parcela>-<total>`; só com transação que gera financeiro. Baixa, boletos e e-mail ficam fora (Recebimentos e etapa 4).
9. **Ligação com o pedido:** `pedidos_nf`, `itens_ped_fatur`, `lotes_series_ped_fatur`, `cad_nf.PEDIDO`; `QTDE_MOV` e `QTDE_FATURADA` aumentam e `QTDE_SEPARADA` diminui; situação FP/FI e da separação; `STATUS_PEDIDO_SEPAR_FINALIZADA` no faturamento integral; `SITUACAO_PEDIDO='P'` da transação vira a pergunta da janela (`atualizar_situacao`).
10. **`EXCLUIR_PEDIDO='S'` da transação (opção a):** o pedido não é apagado na web; só marcado FI. Vale só no desktop.
11. **Estoque e lotes:** rotina única de estoque, no setor informado, do pedido ou da transação; lotes separados no pedido viram lotes da nota. Solicitação de compra automática fica para depois.
12. **Comissões e cliente:** `vend_nf` e comissões pelo motor do Gerador de comissões (e as do pedido com `COMIS_ORC`); primeira e última compra do cliente e da rede/grupo com `ATUALIZA_DATA_COMPRA_REDE_GRUPO`.
13. **Integrações (resposta D):** só as que já estão no SAX Web/API. As pendências que o desktop grava ao faturar são de integrações que a API não tem (Mercos e a integração antiga do SAX Web), então nenhuma pendência é gravada nesta etapa; elas continuam pelo desktop.
14. **Transmissão:** depois de gravar, a janela oferece "Transmitir agora" pelo caminho atual (o mesmo do Gerenciador de faturamentos); `TRANSMITE_SEFAZ_AUTOMATICAMENTE` da transação volta em `transmitir_automatico` para a tela transmitir sem perguntar.
15. **Tela (etapa 1b):** ação Faturar em Vendas > Pedidos (Mais ações, prévia e botão) com a janela de faturar; o cartão "Nota de Saída" vazio sai até a etapa 2; aplicativo depois.
16. **Permissões:** nenhum código novo. 019.16 Faturar (falta no `permissoes_grupos()` da web, etapa 1b), 017.21 Liberar venda, 033.20 Transmitir.
17. **Excluir a nota devolve o pedido:** a exclusão do faturamento desfaz os vínculos e as quantidades, recalcula a situação (FI, FP, AP ou AI; contrato mantém a sua) e a da separação, libera as parcelas e apaga os títulos do responsável financeiro em aberto. Título do responsável já baixado impede a exclusão.
18. **Defeitos não copiados:** os listados acima, mais título do responsável procurado sem a nota, quantidade arredondada para inteiro na solicitação de compra, base do IPI lida do campo errado e ISS com o código de serviço vazio.

**Perguntas respondidas:**
- **A.** `itens_ped_fatur` é a fonte do já faturado; as duas colunas (`QTDE_MOV`, `QTDE_FATURADA`) são gravadas como o desktop, sem corrigir o histórico.
- **B.** Medido: 4 grupos de série+número repetidos, todos em séries com `REPETIR='SIM'`. Índice único fica para avaliar depois.
- **C.** O responsável financeiro (`CLIENTE_FINANC`) entra nesta etapa: para cada parcela, o título do cliente com `AGRUP_DESTINO` = grupo e o do responsável com `AGRUP_ORIGEM` = grupo e `CHAVE_MVTO = 0`, como o agrupamento.
- **D.** Só as integrações que já estão no SAX Web.

## Diferenças em relação ao desktop (de propósito)

- Frete e seguro proporcionais à fração faturada no faturamento parcial.
- Quantidade separada e saldo na unidade do item (o desktop multiplicava só a separada pelo fator).
- Todos os produtos faturados ficam ligados ao pedido em `itens_ped_fatur`.
- `par_orca.FATURADO='S'` só quando o pedido fica FI (o desktop marca todas as parcelas já no parcial).
- Na exclusão, as comissões ainda não pagas (`comis_pgto` sem valor nem data de pagamento), `comis_nf`, `comis_ger` e `mvto_servicos` são apagadas com a nota; só comissão paga impede a exclusão.
- Na conferência de crédito, os defeitos do `BloqueiaVenda`/`LiberaVenda` listados no cabeçalho de `services/vendas/bloqueio_venda/conferencia.js` não foram copiados. Ponto de atenção: `GRUPO_DIAS_ATRASO='N'` passa a ser respeitado (o desktop conferia o atraso do grupo sempre).

## API

- `GET /pedidos_venda/:id/faturar[?transacao=N]` (019.16): pedido, transações de venda liberadas, transação escolhida (financeiro, separação, setor, plano, `situacao_pedido`, transmissão automática), séries com o número e se ele é editável/obrigatório, itens com o que falta e o máximo de agora, parcelas e `permissoes.liberar_credito`.
- `POST /pedidos_venda/:id/faturar` (019.16): corpo `{ transacao, serie, numero_nf, setor, plano, observacoes, atualizar_situacao, liberar_credito, itens: [{ tipo: 'P'|'S', sequencia, quantidade }] }` (item não enviado vai pelo máximo). Respostas: 201 `{ nota, numero, serie, total, titulos, situacao, situacao_separacao, transmitir_automatico, credito_liberado, avisos }`; 403 sem 019.16; 404 pedido inexistente ou de empresa não liberada; 409 número repetido ou venda bloqueada (`codigo: 'credito'`, `motivos`, `pode_liberar`, `permissao` com o caminho da 017.21); 422 com a lista `erros`.
- Testes: `test/vendas/faturar_pedido_*.test.js` e `test/vendas/bloqueio_venda_conferencia.test.js`.

## Parâmetros (catálogo, assunto Faturamentos, nível empresa)

`COBRANCA_FRETE`, `RECALC_VENCTO`, `FATURAR_ITENS_VALOR_ZERO` e `RECALC_TRIBUTOS`. `ESTOQUE_ZERADO` já estava no assunto Estoque. Da transação (cadastro de transações, não entram no catálogo): `VERIF_SEPAR_PROD`, `SITUACAO_PEDIDO`, `EXCLUIR_PEDIDO` (só no desktop), `ATUALIZAR_VENCIMENTO_PARCELAS`, `TRANSMITE_SEFAZ_AUTOMATICAMENTE`, `TIPO_PESSOA`. Do sistema: `ATUALIZA_DATA_COMPRA_REDE_GRUPO`, `COMIS_ORC`, `BLOQUEAR_GRUPO`.

## Pendências

- Etapa 1b (web): ação Faturar, janela, 019.16 no `permissoes_grupos()`, cartão "Nota de Saída", post da wiki, novidade e artefato.
- Etapa 1c (aplicativo), se pedida.
- Solicitação de compra automática, vários pedidos numa nota (etapa 3), boletos/e-mail (etapa 4).
