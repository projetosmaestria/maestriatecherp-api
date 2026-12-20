# Ordem de faturamento: faturar (330.04) e estornar (330.07) pelo SAX Web

- **Data:** 20/12/2026.
- **Pedido:** "pode seguir com o faturar pela ordem de faturamento, não tem chamado por ser melhoria" (o André foi avisado). Sem chamado: melhoria interna.
- **Fontes do desktop** (`../newsax`, ramo `develop`, só consulta):
  - `Forms And Units/VENDAS/OrdensFatur.pas`: Faturar `btnFaturarClick` l. 814-1698, Estornar `popEstonarClick` l. 262-429, Cancelar `Cancelar1Click` l. 472-588;
  - `Forms And Units/VENDAS/CadOrdemFaturPed.pas`: gravação da ordem;
  - `Forms And Units/VENDAS/FuncoesVendas.pas`: `FaturarPedido` l. 1676-1783, `Faturar` l. 1785-10752, `CancelarFatur` l. 10947-12460;
  - `Forms And Units/_Shared/DADOS.pas`: `TCad.ExcluirFatur` l. 16166-17560;
  - `Resources/Permissoes/PERMISSOES.xml`.
- **Antes desta etapa:** `docs/ordem_faturamento/01_levantamento.md` (cadastro, consulta e impressão da ordem) e `docs/faturamento_saida/01..03` (faturar pedido, vários pedidos).

## 1. Resumo do levantamento

**Como o desktop fatura**

- O Faturar do desktop gera **uma nota por pedido ou contrato**. A ordem das notas segue região → sub-região → prioridade → cliente → responsável financeiro → data do pedido (`OrdensFatur.pas:1364`). A série é a do pedido ou, sem ela, a da ordem (`:1338`).
- Cada nota sai pelo mesmo `Faturar` do pedido, **sem transação e sem transmitir** (`:1482`, `:1517`, `:1552`, `:1603`, `:1639`).
- A ligação com a ordem é feita por `criarVinculo` (`:816-863`): grava `fatur_ordem` e `cad_orca.FATUR_ORDEM`.
- Pedidos que entram (`:1323-1359`): situação AI/AP/FP, e FI só com `FATURAR_FATURADOS_ORDEM_FATUR`. Contrato (`TIPO = 4`) entra em qualquer situação.

**Erros e efeitos colaterais do Faturar**

- A ordem vira "F" **antes** da primeira nota (`:1298-1301`). Um erro no meio deixa a ordem faturada, as notas anteriores gravadas e uma nota pela metade (`ERRO_GRAV`, `FuncoesVendas.pas:6508/9769`) sem vínculo.
- Antes de faturar, o desktop regrava a ordem em silêncio e liga **todas** as parcelas dos pedidos (`:976-980`; `CadOrdemFaturPed.pas:1326-1330`).

**Particularidades dentro do `Faturar`**

| Ponto | Regra no desktop | Referência |
|---|---|---|
| Desconto da ordem | Só nos produtos, quando difere do desconto do pedido | `FuncoesVendas.pas:4564-4600` |
| Parcela do contrato | A primeira em aberto ligada à ordem | `:3509-3511` |
| Valor do contrato | Total do contrato, ou proporcional | `:3517-3535` |
| Vencimento do contrato | Dia `INTERVALO_PARCELAS` no mês de `VENC_CONTR` | `:8197-8226` |
| Parcela faturada | Marcada pela data de vencimento | `:8524-8531` |
| Situação do contrato | Não muda | `:9487-9497` |
| Serviços do contrato | Só `QTDE_FATURADA` | `:9307-9310` |
| Status do pedido | Com `STATUS_PEDIDO_SEPAR_FINALIZADA` | `:9462` |
| Reseparação do contrato | Com `SEPAR_AUTO_VENDA` | `:9371-9430` |

**Crédito e NBS**

- Liberação com 031.08 perguntada por vendedor × item (`OrdensFatur.pas:1016-1196`).
- NBS e tributação da ordem gravados em todos os pedidos (`:1199-1283`).

**Estornar**

- Exclui as notas uma a uma por `ExcluirFatur` (`:318`). A exclusão libera **todas** as parcelas do pedido (`DADOS.pas:17047-17049`).
- Depois força AI em todos os pedidos (`:374-377`) e volta a ordem para "A" sempre (`:389`), mesmo com notas não excluídas.
- Grava no log "ESTORNO DA ORDEM DE FATURAMENTO" e "FATURAMENTOS NÃO EXCLUÍDOS ATRAVÉS DO ESTORNO DA ORDEM DE FATUR.".

**Permissões:** 330.04 Faturar (`:905`), 330.07 Estornar (`:277`), 330.08 Cancelar (`:480`), 031.08 Liberar venda (`:1106`, `:1157`) e 033.43 para balanço (`DADOS.pas:16498`).

**Uso real (2 anos, 12 bases)**

- As ordens são faturadas no mesmo dia em que são criadas, com até 528 notas numa ordem.
- Sem uso: agrupar, multifaturamento, distribuição, WMS, "não faturar frete" e devolução.
- Com uso:
  - pedidos;
  - contratos;
  - transação de outras saídas (196 ordens);
  - NFS-e com NBS;
  - modelo 21 (radioscan);
  - ordem de recebimentos (xkeysti).

Os 20 defeitos encontrados no caminho estão na seção 8 do levantamento de 20/12/2026 (resumidos na seção 4 abaixo). Nenhum deles foi copiado (decisão 18).

## 2. Decisões (todas aprovadas em 20/12/2026)

1. **Escopo** (aprovada em 20/12/2026)
   - Entram as ordens de pedidos e de contratos.
   - São recusadas com 422 e a mensagem "Fature no SAX desktop":
     - ordem de recebimentos;
     - série modelo 21/22;
     - multifaturamento;
     - distribuição;
     - WMS;
     - agrupar;
     - devolução.
   - Também recusada (decisão extra, ver seção 3): "não faturar o frete".
2. **Segundo plano** (aprovada em 20/12/2026)
   - Uma transação por nota, com o aviso no sino.
   - Com falha, a ordem continua "A" com as pendências e o botão "Faturar os pendentes".
   - A ordem só vira "F" quando todos os pedidos estão faturados.
   - Há trava contra duas execuções simultâneas.
3. **Uma nota por pedido**, na ordem do desktop (região → cliente). (aprovada em 20/12/2026)
4. **Mesmo motor** `services/vendas/faturar_pedido`, em "modo ordem" (os `ganchos` de `gravacao.faturar`). (aprovada em 20/12/2026)
5. **Transação TIPO 'O'** aceita, também no faturar pedido comum. (aprovada em 20/12/2026)
6. **Desconto da ordem** (`DESC_ORDEM`) só nos produtos, como o desktop. (aprovada em 20/12/2026)
7. **Contrato TIPO 4** (aprovada em 20/12/2026)
   - Fatura a parcela do mês de `VENC_CONTR`.
   - Valor: o total do contrato, ou proporcional com `PARCELA_PROPORCIONAL_CONTRATO`.
   - Se a parcela já tem título, ele é ligado à nota.
   - Só essa parcela é marcada como faturada.
   - A situação do contrato não muda.
8. **Liberação de crédito com 031.08.** (aprovada em 20/12/2026)
9. **NBS e tributação municipal** da ordem gravados nos pedidos; o aviso de NBS sai só para pedido com serviço. (aprovada em 20/12/2026)
10. **Situação dos pedidos e conferência da transação** como no faturar pedido, sem as perguntas inúteis do desktop. (aprovada em 20/12/2026)
11. **"Transmitir as notas"** em lote depois de faturar, via `POST /faturamentos/transmitir` (033.20). (aprovada em 20/12/2026)
12. **Prévia obrigatória**: quantidade de notas, total e pedidos de fora com o motivo. (aprovada em 20/12/2026)
13. **Estornar** (aprovada em 20/12/2026)
    - Nota a nota, pela exclusão existente.
    - A situação de cada pedido é recalculada.
    - Só a parcela daquela nota é liberada.
    - A ordem volta para "A" só quando não sobra nota.
    - Erro numa nota não impede as outras; as notas com erro são listadas.
    - A exclusão pela API (inclusive pelo Gerenciador):
      - apaga `fatur_ordem`;
      - limpa `cad_orca.FATUR_ORDEM`;
      - volta a ordem para "A" quando ela fica sem notas.
    - Título de contrato já recebido continua bloqueando a exclusão, com mensagem clara.
14. **Permissões** (aprovada em 20/12/2026)
    - A API confere 330.04 (faturar e pendentes) e 330.07 (estornar), com 403 e o caminho. Transmitir segue a 033.20.
    - No front, os botões ficam sempre visíveis, com `bloqueio_permissao`.
    - 330.03/.04/.07/.08 entram em `permissoes_grupos()`.
15. **Script em `scripts_banco/`** (aprovada em 20/12/2026)
    - Índices `cad_orca.ORDEM_FATUR` e `fatur_ordem.ORDEM`, se não existirem.
    - Segundo plano pelo sino, sem tabela nova.
16. **Parâmetros no catálogo**, no nível certo e com explicação: `FATURAR_FATURADOS_ORDEM_FATUR`, `MULTI_FATURAMENTO`, `SEPAR_AUTO_VENDA` e `STATUS_PEDIDO_SEPAR_FINALIZADA`. (aprovada em 20/12/2026)
17. **Tela do André** (aprovada em 20/12/2026)
    - Faturar, Faturar os pendentes, Estornar e Transmitir as notas no "Mais ações" e na visualização.
    - Janela de prévia, de progresso e de resultado.
    - Mudanças mínimas nos arquivos dele.
    - A ordem faturada mostra as notas.
18. **Não copiar os 20 defeitos do desktop.** (aprovada em 20/12/2026)
19. **Fora desta etapa:** recebimentos, modelos 21/22 e Cancelar (a 330.08 mostra que o cancelamento é feito no desktop). (aprovada em 20/12/2026)

## 3. Decisões tomadas na implementação (para revisão)

**Seleção dos pedidos**

- **Pedidos da ordem:** entram por `cad_orca.ORDEM_FATUR`, sem exigir parcela ligada. A web liga só as parcelas do mês, e o desktop religava todas (defeito 3).
- **"Não faturar o frete"**: a ordem é recusada (fica no desktop). É o mesmo caso das outras opções sem uso: o núcleo não tira o frete das parcelas.
- **Pedido FI**: fica de fora com o motivo. Com `FATURAR_FATURADOS_ORDEM_FATUR = 'S'`, a mensagem diz que faturar de novo é só pelo desktop.

**Contratos**

- **Situação aceita** (não regravada): EA (aprovado no SAX Web continua EA, como no desktop), AI, AP, FP e FI. Ficam de fora CA (cancelado), RE (reprovado) e BM (baixado). O desktop aceitava qualquer situação.
- **Recusados como pendência** ("fature no desktop"): contrato com produtos e contrato de editora (itens com `PERIODICO_ID`).
- **Parcela:** a do mês de `VENC_CONTR` ainda não faturada, preferindo a ligada à ordem. Sem ela, vira pendência.
- **Vencimento:** dia `INTERVALO_PARCELAS` do contrato no mês da ordem, limitado ao último dia do mês. Sem o deslocamento de `RECALC_VENCTO`.
- **Título preservado no estorno:** é o título da parcela do contrato gerado antes da nota (`HISTORICO` "Contrato..:" com `PARCELA_ID`, ou `TIPO_CONDICAO_PARCELA_ID` do desktop). Ele só perde o `CHAVE_MVTO`. Se já estiver pago, bloqueia a exclusão com a mensagem "estorne a baixa do título antes".

**Desconto da ordem**

- Igual ao desconto dos produtos ou à soma produtos + serviços conta como "sem mudança".
- Quando muda, o desconto dos produtos passa a ser `DESC_ORDEM − DESC_SERV`, rateado pelo bruto, com os centavos no último item.

**Execução**

- **Trava:** em memória por empresa (409 enquanto roda), mais o `FOR UPDATE` da ordem e a conferência "já faturado por esta ordem" em cada nota.
- **Execução interrompida:** uma notificação "P" deixada por uma API reiniciada é marcada "E" na execução seguinte.
- **Estorno também em segundo plano**, com o mesmo acompanhamento. Vai da nota mais nova para a mais antiga.
- **Estorno parcial:** a ordem que ainda tem notas continua "F" (decisão 13).

**Permissões**

- O estorno exige a 330.07, não a 033.04 (como no desktop, que não confere 033.04).
- A 033.43 continua valendo para a nota anterior a balanço; sem ela, a nota fica e aparece no resultado.

**Auditoria**

- A auditoria da exclusão foi movida para `faturamento_exclusao.auditar()`, usada pelo `DELETE /faturamentos` e pelo estorno.
- Log do desktop:
  - faturamento: código '5', "FATURAMENTO DA ORDEM DE FATURAMENTO - Cód.: X; Notas: N; Pedidos não faturados: ..." (SAX Web);
  - estorno: os mesmos textos do desktop.

## 4. Defeitos do desktop não copiados

Todos os 20 do levantamento ficaram de fora. Os principais:

- ordem F antes das notas (1);
- nota pela metade (2);
- regravação silenciosa da ordem (3);
- parcela errada do contrato (4);
- parcela marcada pela data (5);
- pergunta "Atualizar situação?" ignorada (7);
- liberação por vendedor × item (10);
- aviso de NBS em pedido só de produtos (11);
- código de serviço conferido só no último pedido (12);
- `ITEM_SERVICO` não usado (13);
- pedido sem parcela fora sem aviso (14);
- estorno forçando AI e voltando a ordem para A sempre (15);
- todas as parcelas liberadas (16).

O agrupar e a distribuição (8, 19, 20) ficaram fora do escopo.

## 5. Onde está

| Parte | Arquivo |
|---|---|
| Regras puras | `services/vendas/ordem_faturamento/faturar_regras.js` |
| Prévia, faturar, andamento | `services/vendas/ordem_faturamento/faturar.js` |
| Estornar | `services/vendas/ordem_faturamento/estornar.js` |
| Modo ordem no núcleo | `services/vendas/faturar_pedido/gravacao.js` (`ganchos`: `aoCarregar`, `titulos`, `aposGravar`, `aceitaContrato`, `permissaoCredito`), `previa.js` (V/O), `estorno.js` (parcela da nota) |
| Exclusão | `services/financeiro/faturamento_exclusao.js` (`desligarDaOrdem`, título preservado, `auditar`) |
| Rotas | `GET/POST /ordem_faturamento/:id/faturar`, `POST /ordem_faturamento/:id/estornar`, `GET /ordem_faturamento/:id/andamento` |
| Índices | `scripts_banco/script_ordem_faturamento_indices.sql` e `scripts_banco/versao_sax/script_ordem_faturamento_indices.sql` |
| Testes | `test/vendas/ordem_faturamento_faturar.test.js`, `test/financeiro/faturamento_exclusao_saida.test.js` |
| Demo | `demo/dados/ordem_faturamento_faturar.js` |
| Front | `saxweb3.0`: `public/dist/js/general/billing_orders/utils/faturar.js`, `utils/acoes.js`, `view.js`, `app/Views/general/billing_orders/{index,view}.php` |

## 6. Pendências

- **Ordem de recebimentos**: uma nota por título recebido, pelos itens da parcela, sem gerar título, ligando o `ct_receb`. Fica no desktop.
- **Modelos 21/22** (`TIPO_UTILIZACAO`): o núcleo não grava, e o SysNF não reconhece o modelo. Fica no desktop.
- **Cancelar a ordem (330.08)**: depende de um serviço de cancelamento de faturamento que a API não tem (estoque, títulos, comissões e pedido). Fica no desktop. O item aparece no "Mais ações" com o aviso.
- **Piloto** numa base real com ordens grandes (até 528 notas):
  - medir o tempo por nota;
  - conferir a numeração em paralelo com o desktop;
  - conferir contratos com títulos de aprovação do desktop (`TIPO_CONDICAO_PARCELA_ID`).
- **Desktop**: gravar a versão do script de índices na `versao_script_sax`. Falta a autorização e a reserva do número.
- **Wiki**: revisar o post "SAX Web: ordem de faturamento" (`saxweb-ordem-de-faturamento`) com faturar, estornar e transmitir. Depois, preencher o `link_wiki` da novidade.

## 7. Testes no demo e ajustes (20/12/2026)

Casos em `demo/dados/faturamento_saida_casos.js` (o bloqueio de venda fica desligado no demo; o teste liga e desliga).

| Teste | Resultado |
|---|---|
| Desconto da ordem (R$ 10,00 num pedido de R$ 165,00) | Nota com desconto de R$ 10,00 só nos produtos, rateado pelo bruto (6,64 + 3,36), total R$ 155,00 |
| Crédito bloqueado sem a 031.08 | O pedido fica de fora na prévia, sem a caixa de liberar; a prévia passou a dizer que quem tem a 031.08 libera em "Faturar os pendentes" |
| Crédito bloqueado com a 031.08 | "Faturar os pendentes" com "Liberar a venda" fatura o pedido e a ordem vira "Faturada" |
| Trava contra execução dupla | Segundo faturar durante o primeiro: 409 "já está sendo faturada"; dois estornos simultâneos: um 202 e um 409 |
| Transmitir as notas (chamada interceptada, nada transmitido) | Vai para as notas não transmitidas da ordem, uma a uma; rejeição, erro 500 e 403 tratados. O motivo das pendências do SysNF (422 com `erros`) passou a aparecer na lista |
| Botões da visualização | "Faturar" é o primário e "Alterar" fica com contorno (ou primário quando não há "Faturar"); conferido a 1440 e 390 px |
| Comissão em nota com dois pedidos do mesmo produto e quantidade | Cada item ligado ao vendedor do seu pedido pela posição gravada no faturamento (ver `docs/faturamento_saida/03_varios_pedidos.md`) |
