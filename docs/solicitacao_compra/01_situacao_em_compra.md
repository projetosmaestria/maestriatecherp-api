# Solicitações de compra (343): situação "Em compra", faturamento e aplicativo

Levantamento e proposta de 13/11/2026, aprovados no mesmo dia. **API e SAX Web implementados em 13/11/2026** (ver a seção 9); o aplicativo e a wiki ficam para a etapa seguinte; o desktop não foi alterado (seção 11).

## Pedido do usuário

> "Entre a situação aguardando e atendidas da solicitação de compra crie uma situação nova para mostrar as solicitações que estão em orçamento/pedido de compra. Esta situação deve ser exibida na tela ao abrir, junto com as aguardando e informar ao usuário qual o número do orçamento/pedido de compra e a data prevista de entrega. Ao abrir a visualização da solicitação de compra mostre a informação do pedido de compra e previsão de entrega. Após o faturamento mostre os dados do faturamento. A solicitação de compra só muda para atendida ao faturar a entrada e a data que foi atendida a solicitação deve ser a do faturamento. Crie um botão no aplicativo de celular para que o usuário possa fazer solicitações de compra com as mesmas características que no SAXweb."

## Resumo

- Hoje a solicitação vira **Atendida** quando a cotação **gera o orçamento**, e não no faturamento. Isso vale para o desktop (`VENDAS/Cotacao.pas`, linha ~474) e para a API (`controllers/compra/cotacao_compra_acoes.js`, `gerarOrcamentos`). Não existe coluna de data de atendimento.
- A ligação solicitação → orçamento/pedido existe **só pela cotação**: solicitação → cotação → fornecedor escolhido no mapa → `for_cota.ORCAMENTO` → `cad_comp` → `pedidos_nf` → `cad_nf`. Na engepad, só 14 das 5.406 solicitações chegam a um orçamento por esse caminho. As outras 5.132 atendidas foram marcadas à mão, sem nenhum vínculo.
- **Recomendação:** a situação "Em compra" passa a ser **calculada pela API** a partir desses vínculos, sem gravar valor novo na coluna `solic_compra.SITUACAO`, que é um `ENUM('W','A','R')` do desktop. "Atendida" também passa a ser calculada a partir da nota de entrada não cancelada, com a data da nota. Assim:
  - a nota de entrada faturada pelo desktop é reconhecida sem mexer no desktop;
  - o desktop continua funcionando como hoje.
- Gravar um valor novo (`C`) exigiria alterar cinco units do desktop e a estrutura da tabela. Sem essas alterações, as solicitações sumiriam da tela do desktop e sairiam como "Rejeitado" no relatório (ver seção 2.2).

---

## 1. Como é hoje

### 1.1 Situações

| Valor | Banco (`solic_compra.SITUACAO`) | SAX Web (`services/compras/solicitacao_compra.js`) | Desktop (`SolicCompra.pas` / `RelSolicCompra.pas`) |
|---|---|---|---|
| `W` | Aguardando (padrão) | Aguardando | Caixa "Aguardando" / "Aguardando" |
| `A` | Atendida | Atendida | Caixa "Atendida" / "Atendido" |
| `R` | Rejeitada | Rejeitada (com motivo) | Caixa "Rejeitada" / `Else "Rejeitado"` |

- `solic_compra.SITUACAO` é `ENUM('W','A','R') NOT NULL DEFAULT 'W'`. Um valor fora da lista falha no modo estrito ou vira `''`.
- `solic_servico.SITUACAO` (tabela só da web) é `CHAR(1)` com os mesmos valores.
- Distribuição na engepad local:

| Situação | Qtde | Com cotação | Período |
|---|---|---|---|
| W | 87 | 3 | 29/06/2026 a 06/10/2026 |
| A | 5.280 | 145 | 06/01/2022 a 02/10/2026 |
| R | 39 | 0 | 19/04/2022 a 06/11/2026 |
| `solic_servico` | 0 | — | — |

Todas as solicitações têm `GERACAO = 'M'` (manual); a geração automática não é usada nessa base.

### 1.2 Quem grava cada situação

| Evento | Desktop | SAX Web / API |
|---|---|---|
| Inclusão | `CadSolicCompra.pas`: `W`, avisa se o produto já tem outra solicitação aguardando | `POST /solicitacoes_compra`: `W`, `GERACAO M` |
| Solicitação automática | `NF.pas` linha ~31994: faturamento de saída com o parâmetro da empresa `SOLIC_COMPRA_AUTOMATICA = S` (`Cad.geraSolicitacaoCompraAutomatica`, fora deste repositório) | Não gera |
| Entra na cotação | `CadCotacao.pas` linha ~1452: `LIG_ID_COTACAO = cotação`. Também grava `pro_cota.LIG_ID_SOLICITACAO` | `cotacao_compra.js` linhas ~926 e 928: as duas ligações |
| Cotação regravada | `CadCotacao.pas` linha ~1299: `LIG_ID_COTACAO = 0` para **todas** as solicitações da cotação, inclusive as atendidas, e liga de novo só as da lista | Zera só as `W` |
| **Cotação gera o orçamento** | `Cotacao.pas` linha ~474: `SITUACAO = 'A'` para o produto da cotação, **sem conferir se estava W** | `cotacao_compra_acoes.js` linha ~466: `A` (só as `W`), avisa o solicitante "atendida" |
| Cotação cancelada | — | `LIG_ID_COTACAO = 0` nas `W` |
| Cotação excluída | `Cotacao.pas` linha ~917: `W` + `LIG_ID_COTACAO = 0` | `cotacao_compra_acoes.js` linha ~663: o mesmo |
| Orçamento excluído | `ORCA_PED_COMPRA.pas` `btnExcluirClick`: `for_cota.ORCAMENTO = 0` e cotação de volta para `EA`; **a solicitação continua `A`** | A web não exclui orçamento |
| Orçamento ou pedido cancelado/reprovado | Não mexe na solicitação | Não mexe |
| Pedido aprovado ou finalizado | Não mexe | Não mexe |
| **Nota de entrada faturada** | `NF.pas` não mexe na solicitação; atualiza `pro_comp.QTDE_FATURADA`, `cad_comp.SITUACAO` (FP/FI) e grava `pedidos_nf` | O faturamento de entrada da API (`services/financeiro/faturamento_entrada.js`, usado pelo aplicativo) **não importa pedido de compra** nem grava `pedidos_nf` |
| Marcar atendida / rejeitada | `SolicCompra.pas`: só a partir de `W`, permissão 343.06 | `POST /solicitacoes_compra/situacao`: o mesmo, com motivo obrigatório na rejeição |
| Estornar para aguardando | `Estornarparasituao1Click`: qualquer situação ≠ W volta para `W` (343.06) | Só sem cotação ligada |

**Consequências na base hoje:**

- 136 solicitações estão **atendidas em cotações ainda em aberto** e sem orçamento. Isso indica marcação manual ou orçamento excluído no desktop: o desktop não devolve a solicitação para aguardando.
- 5.132 atendidas não têm nenhum vínculo: o comprador marcou à mão.

### 1.3 Ligação solicitação → cotação → orçamento/pedido → nota

```
solic_compra (CODIGO, PRODUTO, LIG_ID_COTACAO)
  └─ pro_cota (COTACAO, PRODUTO, LIG_ID_SOLICITACAO)   ← volta para a solicitação
  └─ valor_cota (COTACAO, PROD_SERV='P', COD_PROD_SERV=PRODUTO, FORNECEDOR, MARCADO='S')  ← fornecedor escolhido
       └─ for_cota (COTACAO, FORNECEDOR) .ORCAMENTO  → cad_comp.CODIGO (orçamento e pedido são o mesmo registro)
            └─ pro_comp (ORDEM = cad_comp.CODIGO, PRODUTO, QUANTIDADE, QTDE_FATURADA)
            └─ pedidos_nf (PEDIDO = cad_comp.CODIGO, COMP_VEND='C', NF = cad_nf.CODIGO)
                 └─ cad_nf (SERIE, NUMERO_NF, DATA_EMISSAO, DATA_SAIDA_ENTRADA, CODIGO_CLI_FOR, CANCELADA)
                 └─ mvto_produtos (CHAVE_MVTO = cad_nf.CODIGO, PRODUTO, QUANTIDADE)
```

- **Orçamento e pedido** são o mesmo registro de `cad_comp`:
  - `EA` = orçamento em aberto; `RE` = reprovado;
  - `AI`/`AP` = pedido aprovado (total ou parcial); `FP` = faturado parcial; `FI` = finalizado; `BM` = baixado;
  - `CA` = cancelado. É pedido se tem `DATA_PEDIDO`.
  - O "Finalizar" (`orcamento_compra_acoes.js` `finalizar`, ou o desktop `Finalizar1Click`) muda de `EA` aprovado para `AI`/`AP` e grava `DATA_PEDIDO`. O número continua o mesmo.
- **Cotação:** `cad_cota.SITUACAO`: `EA` em aberto, `AP` aprovada (todos os fornecedores com item escolhido já têm orçamento), `RE` cancelada.
- **Serviços (web):**
  - `solic_servico.LIG_ID_COTACAO` (cotação) e `LIG_ID_ORCAMENTO` (orçamento gerado, gravado pela API ao gerar);
  - itens do pedido em `ser_comp` (`QTDE_FATURADA`), itens da nota em `mvto_servicos`.
- **Previsão de entrega:** `cad_comp.DATA_RECEB` (+ `HORA_RECEB`, `INFO_ENTREGA`).
  - Preenchida em todos os 198 pedidos AI/AP/FP da base.
  - O "Finalizar" da web pode recalcular pelo prazo do fornecedor (`cad_forn.PRAZO_PREVISAO_ENTREGA_DIAS`).
  - A cotação tem também `pro_cota.DATA_PREVISAO` (texto `dd/mm/aaaa`), que é a previsão pedida ao fornecedor, não a do pedido.
- **Nota de entrada:** `pedidos_nf` (`COMP_VEND = 'C'`) liga o pedido à nota.
  - Fallback: `cad_nf.PEDIDO`, usado em `faturamento_acoes.js`.
  - Dados da nota: série e número (`SERIE`, `NUMERO_NF`), emissão (`DATA_EMISSAO`), entrada (`DATA_SAIDA_ENTRADA`), fornecedor (`CODIGO_CLI_FOR` com `CLI_FOR = 'F'`), cancelada (`CANCELADA = 'S'`), quantidade do produto (`mvto_produtos.QUANTIDADE` com `CHAVE_MVTO = cad_nf.CODIGO`).
  - `pro_comp.QTDE_FATURADA` acumula o que foi faturado de cada item do pedido.
- **Quando a transação exclui o pedido no faturamento:**
  - Com `transacoes.EXCLUIR_PEDIDO = 'S'`, o desktop **apaga** `cad_comp`, `pro_comp` e `par_comp` ao finalizar (`NF.pas` linha ~34526).
  - `pedidos_nf` continua e é a única ligação que sobra (70 linhas de compra apontam para pedido que não existe mais).
  - Nenhuma transação da engepad usa `EXCLUIR_PEDIDO = 'S'`, mas o cálculo precisa prever o caso.
- **Se a situação do pedido não é atualizada no faturamento:** com `transacoes.SITUACAO_PEDIDO = 'N'`, o desktop não muda `cad_comp.SITUACAO` (com `P`, pergunta). `pro_comp.QTDE_FATURADA` e `pedidos_nf` são gravados do mesmo jeito. Por isso o cálculo não deve depender só de `FI`.

Exemplos reais (engepad):

| Solicitação | Pedido | Situação do pedido | Previsão | Qtde pedida / faturada | Nota |
|---|---|---|---|---|---|
| 3 | 4 | FI | 07/01/2022 | 7 / 7 | 4-29073, emitida e com entrada em 06/01/2022 |
| 7 | 48 | FI | 01/02/2022 | 5 / 10 | Duas notas (24/01 e 03/02/2022) |
| 2517 | 8919 | BM | 17/06/2025 | 10 / 0 | 4-45085, emitida em 16/06/2025 e com entrada em 30/06/2025 |

O pedido 8919 tem nota vinculada, mas foi baixado à mão com `QTDE_FATURADA` zerada.

### 1.4 Hoje, evento por evento

- **Gera o orçamento** (pela cotação, no desktop ou na web): a solicitação vira **Atendida** na hora. Na web, o solicitante recebe "atendida pela cotação X (orçamento Y)". Não há data de atendimento.
- **Aprova ou finaliza o pedido:** nada muda na solicitação.
- **Fatura a nota de entrada:** nada muda na solicitação. O pedido vai para FP/FI e as quantidades faturadas são gravadas.
- **Exclui o orçamento no desktop:** a solicitação fica Atendida, ligada a uma cotação reaberta.

---

## 2. Situação nova "Em compra"

### 2.1 Valor

- Sugestão: **`C` – Em compra** (o `C` não é usado em `solic_compra`).
- Rótulo na tela: "Em compra", com a linha secundária "orçamento 1234" ou "pedido 1234 · entrega 20/11/2026".
- Selo em azul, entre o amarelo de "Aguardando" e o verde de "Atendida".

### 2.2 Como o desktop reage a um valor gravado que ele não conhece

Se `C` for gravado em `solic_compra.SITUACAO`:

1. **Banco:** é preciso `ALTER TABLE solic_compra MODIFY SITUACAO ENUM('W','A','R','C')`. É tabela do desktop: o script entra em `api/scripts_banco/` e em `versao_script_sax`.
2. **`SolicCompra.pas`** (`ExibirDados`): o filtro é `SITUACAO In ("Z", ...)` com as caixas W/A/R. **As solicitações `C` somem da consulta do desktop.** Na grade, a cor do `Else` é a mesma de Aguardando.
3. **`RelSolicCompra.pas`:** `Case ... Else "Rejeitado"`: com "Todas", **`C` sai como "Rejeitado"**.
4. **Estornar situação** (343.06): volta qualquer situação ≠ W para W sem zerar `LIG_ID_COTACAO`. Em `C`, deixaria a solicitação aguardando, mas presa à cotação.
5. **Alterar:** bloqueado para ≠ W. Nesse ponto não há problema.
6. **`Cotacao.pas`** (gerar orçamento): grava `A` sem conferir a situação de antes. Orçamento gerado no desktop **pula o `C`**.
7. **`NF.pas`** (faturamento): não mexe na solicitação. **`C` nunca vira `A`** quando a entrada é feita no desktop.
8. **`ORCA_PED_COMPRA.pas`** (excluir ou cancelar o orçamento ou o pedido): não mexe na solicitação.
9. **`CadCotacao.pas`** (lista de solicitações para a cotação): `LIG_ID_COTACAO` 0/nulo e `SITUACAO NOT IN ("A","R")`. Uma solicitação `C` ligada à cotação não aparece, como hoje.

Resumo: **o desktop não quebra** (não há conversão que falhe com o valor desconhecido), **mas mostra errado ou esconde.** E, sem alteração em `Cotacao.pas` e `NF.pas`, o fluxo do `C` só funciona quando tudo é feito pela web.

### 2.3 Gravar no banco × calcular na consulta

| | A) Gravar `C` em `SITUACAO` | B) Calcular na API (recomendada) |
|---|---|---|
| Banco | `ALTER` do ENUM e coluna nova de data de atendimento na tabela do desktop | Nada na tabela do desktop. Opcional: índice `for_cota(ORCAMENTO)` |
| Desktop | 5 units a alterar: `Cotacao.pas`, `NF.pas`, `SolicCompra.pas`, `RelSolicCompra.pas`, `ORCA_PED_COMPRA.pas`. Versão nova distribuída antes do SAX Web | Nenhuma alteração obrigatória. O desktop continua mostrando "Atendida" quando o orçamento é gerado, como hoje |
| Nota faturada no desktop | Exige alteração no `NF.pas` ou uma rotina da API que confira e grave | Reconhecida na próxima consulta: a API lê `pedidos_nf` e `cad_nf` |
| Nota cancelada ou excluída | Precisa de código para voltar de A para C | Automático: nota cancelada não conta |
| Data de atendimento | Coluna nova | A data da nota (`DATA_SAIDA_ENTRADA`, ou `DATA_EMISSAO` se vazia) |
| Filtro e ordenação | Índice simples | Expressão com subconsultas sobre cerca de 5,5 mil linhas, com índices que já existem (`valor_cota` único, `for_cota` único, `pro_comp(ORDEM,…)`, `pedidos_nf.PEDIDO`) |
| Aviso ao solicitante na atendida | Do ponto que grava | Precisa de uma rotina periódica (node-cron, como `services/financeiro/alcada/cron.js`) que ache as que viraram atendidas e avise uma vez |
| Divergência web × desktop | Nenhuma depois da versão nova do desktop | O desktop mostra "Atendida" quando a web mostra "Em compra" (só no desktop) |

**Regra do cálculo (opção B)**, por solicitação de produto, na ordem:

1. `SITUACAO = 'R'` → **Rejeitada**.
2. Achar o orçamento/pedido do item:
   - cotação da solicitação: `LIG_ID_COTACAO`, ou `pro_cota.LIG_ID_SOLICITACAO`, que sobrevive à regravação da cotação no desktop;
   - fornecedor marcado (`valor_cota.MARCADO = 'S'`);
   - `for_cota.ORCAMENTO > 0`.
   - Opcional: o vínculo direto da decisão 8.
3. Com nota de entrada **não cancelada** desse pedido (`pedidos_nf`, `COMP_VEND = 'C'`) **e** item totalmente faturado → **Atendida**, com a data da última nota. "Totalmente faturado" vale se acontecer qualquer uma destas:
   - `pro_comp.QTDE_FATURADA >= QUANTIDADE`;
   - o pedido está `FI`;
   - o pedido foi apagado pelo faturamento (`pedidos_nf` sem `cad_comp`);
   - o pedido foi baixado (`BM`) depois de ter nota (decisão 6).
4. Com o orçamento/pedido existente e não `CA`/`RE` → **Em compra**: número, se é orçamento ou pedido, situação, fornecedor, previsão (`DATA_RECEB`) e, se houver nota parcial, "recebido X de Y".
5. Com o orçamento/pedido `CA`/`RE`, ou com o vínculo perdido (orçamento excluído) → **Aguardando**, com o aviso "o pedido X foi cancelado" (decisão 5).
6. Se não, a situação gravada:
   - `A` sem vínculo → **Atendida** (marcada à mão), sem data da nota. Mostra a data do histórico, se houver;
   - `W` → **Aguardando** (com "em cotação" quando houver cotação, como hoje).

Para serviços (`solic_servico`), o caminho é `LIG_ID_ORCAMENTO` → `ser_comp` → `pedidos_nf`/`mvto_servicos`. É tabela da web, então dá para gravar `C` nela sem afetar o desktop, mas é melhor usar a mesma regra calculada nos dois tipos.

### 2.4 Quem muda a situação, nos dois sentidos (opção B)

| Sentido | Onde | O que fazer |
|---|---|---|
| Entra em orçamento/pedido | `cotacao_compra_acoes.js` `gerarOrcamentos` (web) e `Cotacao.pas` (desktop) | Nada novo no banco: o vínculo `for_cota.ORCAMENTO` já basta. Manter `SITUACAO = 'A'` como hoje, para o desktop não oferecer a solicitação em outra cotação (decisão 3). Trocar o aviso ao solicitante de "atendida" para "entrou no orçamento X" |
| Volta a aguardando: orçamento reprovado ou pedido cancelado **pela web** | `orcamento_compra.js` `reprovar` e `orcamento_compra_acoes.js` `cancelar` | Na mesma transação: as solicitações dos itens desse orçamento voltam para `W` com `LIG_ID_COTACAO = 0` (ficam livres para outra cotação no desktop e na web). Auditoria e aviso ao solicitante |
| Volta a aguardando: o mesmo **pelo desktop** (ou orçamento excluído) | O desktop não avisa | O cálculo já mostra "Aguardando (pedido X cancelado)". A ação "Voltar para aguardando" (343.06) passa a ser aceita quando o vínculo está desfeito (hoje ela é bloqueada pela cotação ligada) e grava `W` + `LIG_ID_COTACAO = 0`. Também em lote |
| Vira atendida no faturamento | Desktop `NF.pas` (único lugar que fatura pedido de compra hoje) | Nada a gravar: o cálculo reconhece a nota. Para avisar o solicitante, uma rotina a cada 10 minutos, por empresa (`bancoEmpresa.paraCadaEmpresa`), acha as que viraram atendidas e ainda não foram avisadas (`notificacao.criar`, uma por solicitante) |
| Volta de atendida para em compra | Nota cancelada ou excluída (desktop) ou pedido reaberto (`orcamento_compra_acoes.js` `reabrir`) | Automático pelo cálculo |

**Onde fica o faturamento da entrada:**

- Desktop: `VENDAS/NF.pas`.
  - Grava `pedidos_nf` (linhas ~28160 e ~33801).
  - Atualiza `pro_comp` (linhas ~33988 e ~34120) e a situação do pedido (linhas ~34450 a ~34500).
  - Exclui o pedido com `EXCLUIR_PEDIDO` (linha ~34526).
  - Também chama `InserePendenciaIntegracaoSAXWEB(oiPedidoCompra, …)` (tabela `pendencias_integracao`, objeto `PEDIDO_COMPRA`). Isso só acontece quando a situação do pedido muda e é da integração antiga com o SAX Web. Não serve de gatilho confiável.
- API: `services/financeiro/faturamento_entrada.js` (`POST /faturamentos`, usado pelo "Faturamento de entrada" do aplicativo) **não liga a nota a pedido de compra**. Se o cliente der entrada pelo aplicativo, a solicitação nunca vira atendida sozinha (decisão 13).

**Ponto de atenção: nota faturada pelo desktop.**

- Com a opção B, a API não precisa ser avisada: ela lê `pedidos_nf`/`cad_nf` a cada consulta. **Não é preciso mexer no desktop** para a regra funcionar.
- O que fica sem gatilho é o **aviso** ao solicitante. Ele sai pela rotina periódica (atraso de até 10 minutos).
- A alternativa com gatilho exige incluir no `NF.pas` uma chamada à API ou um `UPDATE` na tabela de solicitações. O trigger está descartado pela regra "evite triggers".
- **Alterações recomendadas ao time Delphi (não obrigatórias, para registrar):**
  - a) `Cotacao.pas`: filtrar `SITUACAO = "W"` ao marcar `A`;
  - b) `ORCA_PED_COMPRA.pas` `btnExcluirClick`/`Cancelar1Click`: devolver as solicitações do orçamento para `W` + `LIG_ID_COTACAO = 0`;
  - c) `CadCotacao.pas` linha ~1299: zerar `LIG_ID_COTACAO` só das `W`;
  - d) mais tarde, se a decisão 2 mudar, mostrar "Em compra" na consulta e no relatório.

---

## 3. Telas do SAX Web

### 3.1 Listagem (`app/Views/purchase/purchase_requests/index.php` + `public/dist/js/purchase/purchase_requests/utils/listagem.js`)

- **Filtro de situação:**
  - Hoje é um seletor segmentado W/A/R/Todas, que abre em "Aguardando".
  - Passa a ter "**Pendentes**" (Aguardando + Em compra, padrão ao abrir), "Aguardando", "Em compra", "Atendidas", "Rejeitadas" e "Todas".
  - Com 6 opções, vira um select comum (o seletor segmentado é para até ~4) (decisão 9).
  - A API já aceita lista (`situacao=W,C`). A situação passa a ser filtrada pela expressão calculada, fora da subconsulta unificada, com um pré-filtro dentro dela (`SITUACAO IN ('W','A')` quando o pedido não inclui R).
  - O `sessionStorage` antigo com `W` continua valendo.
- **Coluna Situação:**
  - selo "Em compra" com a linha "pedido 8919 · entrega 17/06/2025", ou "orçamento 12100 · aguardando aprovação";
  - "Atendida" com "nota 4-45085 · 30/06/2025";
  - "Aguardando" com "pedido 8919 cancelado", quando for o caso.
- **Colunas novas no catálogo `COLUNAS`** (`solicitacao_compra_filtros.js`):

  | Chave | Rótulo | Tipo | Padrão |
  |---|---|---|---|
  | `compra_numero` | Orçamento/pedido | número (link para `purchase/purchase_quotes/view/N`) | sim |
  | `compra_tipo` | Orçamento ou pedido | texto | não |
  | `compra_situacao` | Situação do orçamento/pedido | texto | não |
  | `compra_fornecedor` | Fornecedor da compra | texto | não |
  | `previsao_entrega` | Previsão de entrega | data | sim |
  | `nota_entrada` | Nota de entrada | texto (série-número) | não |
  | `data_atendimento` | Atendida em | data | não |
  | `qtde_recebida` | Quantidade recebida | quantidade | não |

- **Filtro avançado (`CAMPOS`):** os mesmos campos, mais:
  - "Está em compra" (`sn`);
  - "Previsão de entrega vencida" (`sn`: em compra com `DATA_RECEB` < hoje);
  - "Atendida pelo faturamento" (`sn`: × marcada à mão).
  - O campo `situacao` passa a usar o valor calculado.
- **Exportação** (`Purchase_requests::exportar`): XLSX/CSV seguem as colunas da grid, que já incluem as novas. No PDF, a coluna Situação mostra o texto calculado e o número do pedido.
- **Prévia** (`utils/detalhe.js`): a seção "Cotação" já lista os orçamentos da cotação. Ela vira "**Compra**" (orçamento ou pedido do item, fornecedor, situação, previsão de entrega, quantidade pedida e recebida). Ganha também uma seção "**Faturamento**" (notas com série-número, data de entrada, fornecedor, quantidade do produto) quando houver nota.
- **Mais ações:**
  - "Abrir pedido de compra" (atalho para `purchase/purchase_quotes/view/N`, com 027.01/028.01);
  - "Voltar para aguardando" aceito quando o pedido foi cancelado.

### 3.2 Visualização (`app/Views/purchase/purchase_requests/form.php` + `form/principal.js`)

- O aviso `#aviso_situacao` diz, por exemplo: "Em compra no pedido 8919 (fornecedor X), entrega prevista para 17/06/2025".
- Card "**Compra**" (só na visualização e na edição; não aparece em "aguardando sem cotação"):
  - cotação;
  - orçamento ou pedido com link e situação;
  - fornecedor;
  - data do pedido;
  - previsão de entrega (`DATA_RECEB` + hora/informação de entrega);
  - quantidade pedida.
- Card "**Faturamento**" (depois da nota): uma linha por nota, com série-número, data de entrada (a data de atendimento), data de emissão, fornecedor, quantidade do produto e "cancelada" quando for o caso. Link para a nota em Faturamentos (permissão do faturamento).
- Permissões:
  - o número do pedido e a previsão aparecem para quem tem 343.01;
  - o link do pedido segue 027.01/028.01 (`bloqueio_permissao`, sem esconder);
  - valores não são mostrados (nada de custo).
- GET `/solicitacoes_compra/:id` e `/servico/:id` passam a devolver `compra` e `faturamento` (mesma função de cálculo da listagem).

### 3.3 Post da wiki

Revisar o 5656 ("SAX Web: solicitações de compra"): situações, a nova "Em compra", quando vira atendida, o card Compra/Faturamento, novas colunas e filtros, e Pontos de atenção (o desktop mostra "Atendida" ao gerar o orçamento; a entrada feita sem pedido não atende a solicitação). Prints com dados do demo: incluir em `api/demo/gerar_dados.js` uma solicitação em compra, uma atendida por nota e uma com pedido cancelado.

---

## 4. Aplicativo (Flutter, `/Users/rodneyfarias/saxweb-aplicativo`)

### 4.1 O que a tela web tem

- **Cabeçalho:**
  - Empresa: obrigatória, ativa e liberada ao usuário.
  - Solicitante: o próprio usuário. Outro colaborador só com 343.07.
  - Data: hoje, só leitura.
- **Itens:** até 100 por vez; cada item vira uma solicitação.
- **Tipo Produto** (`solic_compra`):
  - produto: ativo e sem grade, pela busca compartilhada `helpers/buscas/produto.js`;
  - quantidade na unidade básica: > 0, inteira se a unidade não é fracionável, casas de `DECIMAL_PROD_QTDE_COMPRAS`;
  - data esperada: opcional, ≥ hoje;
  - observação: **obrigatória**, até 2.000 caracteres;
  - aviso de outras solicitações aguardando do mesmo produto (`GET /solicitacoes_compra/aguardando`);
  - não aceita o mesmo produto repetido.
- **Tipo Serviço** (`solic_servico`):
  - serviço do cadastro ou descrição livre;
  - quantidade com 2 casas;
  - unidade informativa (UN, H, DIA, M², M, VB);
  - escopo: obrigatório, com tamanho mínimo;
  - local de execução;
  - setor (`/setor/`) e centro de custo (`/centro_custo/`);
  - data desejada;
  - observação;
  - **anexos**: até 5 arquivos de até 5 MB (PDF, imagem, Word, Excel, texto, DWG, ZIP), em base64, cada um com "enviar ao fornecedor".
- **Permissões (343):**
  - .01 Consultar, .02 Nova, .03 Alterar, .04 Excluir, .05 Relatórios, .06 Alterar situação, .07 Em nome de outro;
  - 029.02 para levar à cotação.
  - Visibilidade por empresa liberada.
- **Endpoints:**
  - `GET /solicitacoes_compra/padroes` (empresas, usuário, decimais);
  - `GET /solicitacoes_compra/aguardando`;
  - `POST /solicitacoes_compra`;
  - `GET /solicitacoes_compra/:id` e `/servico/:id`;
  - `GET /servico` e `/produto` para as buscas.
  - **Atenção:** `padroes` e `aguardando` exigem 343.01 (Consultar). Quem só tem 343.02 (Nova) não consegue abrir o formulário, nem na web (decisão 11).

### 4.2 Requisições já feitas no aplicativo (modelo)

- Menu Compras/Estoque (`lib/screens/modulos/compras/compras_estoque_screen.dart`), grupo "Solicitações": "Solicitação de requisição", "Solicitação de transferência" e "Minhas solicitações", também como atalhos na tela inicial do módulo.
- Arquivos:
  - `lib/screens/compras/solicitacoes/solicitacao_form_screen.dart` (formulário);
  - `minhas_solicitacoes_screen.dart` (lista paginada só do usuário, com selo de situação);
  - `solicitacao_detalhe_screen.dart`;
  - serviço `lib/services/compras/solicitacoes_estoque.dart`.
- Endpoints próprios: `GET requisicoes/minhas` e `requisicoes/minhas/:id`.
- Permissões em `lib/services/permissoes_usuario.dart` (`PermissoesEstoque`), pelo `GET auth/acesso`. Sem permissão, o botão aparece e o toque mostra o acesso negado com o caminho (053.01/053.02).
- Busca de produto: `lib/widgets/produtos/busca_produtos.dart` (compartilhada).
- O aplicativo tem `image_picker` (câmera/galeria), mas **não tem `file_picker`**.

### 4.3 Proposta

- **Menu:** no grupo "Solicitações" de Compras/Estoque:
  - "**Solicitação de compra**" (ícone `add_shopping_cart`);
  - "**Minhas solicitações de compra**", ou uma aba em "Minhas solicitações" que junta requisições e compras (decisão 12).
  - Também atalho na tela inicial do módulo.
- **Pastas novas:** `lib/screens/compras/solicitacoes_compra/` (`solicitacao_compra_form_screen.dart`, `minhas_solicitacoes_compra_screen.dart`, `solicitacao_compra_detalhe_screen.dart`) e `lib/services/compras/solicitacoes_compra.dart`. A pasta `solicitacoes/` atual é das requisições de estoque.
- **Formulário** (mesmas regras da web, validadas de novo pela API):
  - empresa (lista de `padroes`, com a do login já marcada);
  - solicitante: o usuário; "outro" só com 343.07, pela busca de colaborador;
  - lista de itens com "Adicionar produto" (busca compartilhada, leitor de código de barras) e "Adicionar serviço";
  - produto: quantidade, data esperada e observação;
  - serviço: busca no cadastro ou descrição livre, quantidade, unidade, escopo, local, setor, centro de custo, data e observação;
  - **anexos dos serviços**: fotos pela câmera ou galeria (`image_picker`), já reduzidas. PDF e outros arquivos com `file_picker` (decisão 10);
  - aviso "já há N solicitações aguardando deste produto";
  - erro 422 da API: mantém os dados e lista os campos.
- **Minhas solicitações de compra:**
  - lista paginada das solicitações do usuário (produtos e serviços), com filtro Pendentes/Atendidas/Rejeitadas/Todas e selo da situação (Aguardando, Em compra, Atendida, Rejeitada);
  - linha secundária com "pedido N · entrega dd/mm" ou "nota N · dd/mm";
  - detalhe com os blocos Compra e Faturamento e o motivo da rejeição.
  - Sem alterar nem excluir no aplicativo na 1ª etapa (decisão 12).
- **Permissões:**
  - "Solicitação de compra" pede 343.02;
  - "Minhas" pede 343.01 **ou** 343.02, porque são só as do próprio usuário;
  - sem elas, o aviso com o caminho `… > Aba Venda e Faturamento > Compra > 343 - Solicitações de compra > 343.0X`;
  - códigos em `PermissoesCompras` (novo).
- **Endpoints da API:**
  - `GET /solicitacoes_compra/minhas` (só `SOLICITANTE = usuário`, 343.01 ou .02, mesma situação calculada, `situacao=W,C` padrão, paginado);
  - `GET /solicitacoes_compra/minhas/:chave` (P-123/S-12; 404 se não for do usuário);
  - `padroes` e `aguardando` aceitam 343.02;
  - os demais já existem.
  - Os avisos de "entrou em compra", "atendida" e "rejeitada" já aparecem na tela Avisos do aplicativo (notificações).
- **Post da wiki:** "SAX App: solicitações de compra" (`saxapp-solicitacoes-de-compra`), citando o 5656 e vice-versa. Prints da tela do celular contra a API demo.

---

## 5. Revisão do banco

### 5.1 Estrutura

| Tabela (banco) | Chave primária | Índices | Chaves estrangeiras | Observações |
|---|---|---|---|---|
| `solic_compra` (principal, desktop, latin1) | `CODIGO` | DATA, FILIAL, SOLICITANTE, PRODUTO, SITUACAO, `IX_LIG_ID_COTACAO` | nenhuma (correto: o desktop grava 0) | `SITUACAO` ENUM W/A/R; sem data de atendimento; `LIG_ID_COTACAO` aceita nulo e 0 |
| `solic_servico` (principal, web, utf8mb4) | `CODIGO` | (FILIAL,SITUACAO), DATA, SOLICITANTE, SERVICO, (LIG_ID_COTACAO,SERVICO), LIG_ID_ORCAMENTO | nenhuma | `SITUACAO` CHAR(1) |
| `pro_cota` | `CODIGO` | SEQUENCIA, PRODUTO, (COTACAO,PRODUTO) | nenhuma | **Sem índice em `LIG_ID_SOLICITACAO`**: usado em `cotacaoItem()` e no cálculo novo (193 linhas, pequeno hoje) |
| `valor_cota` | `CODIGO` | único (COTACAO,PROD_SERV,COD_PROD_SERV,FORNECEDOR), MARCADO… | FORNECEDOR → cad_forn | ok |
| `for_cota` | `CODIGO` | único (COTACAO,FORNECEDOR), SEQUENCIA, FORNECEDOR | FORNECEDOR → cad_forn | **Sem índice em `ORCAMENTO`**: usado do pedido para a solicitação (reprovar/cancelar) |
| `cad_comp` | `CODIGO` (+ único repetido `CODIGO`) | FILIAL, SITUACAO, DATA_RECEB… | moeda, status, fornecedor | Índice único duplicado com a PK (não mexer, é do desktop) |
| `pro_comp` | `CODIGO` | único (ORDEM,SEQUENCIA), PRODUTO… | moeda | ok |
| `pedidos_nf` | `CODIGO` | único (NF,PEDIDO,COMP_VEND), NF, PEDIDO | nenhuma | ok |
| `cad_nf` | — | — | — | `CANCELADA`, `DATA_SAIDA_ENTRADA`, `DATA_EMISSAO` |

### 5.2 Vínculos (engepad local)

| Campo | Zero | Nulo | Órfão |
|---|---|---|---|
| `solic_compra.FILIAL` | 0 | — | 0 |
| `solic_compra.SOLICITANTE` | 0 | — | 0 |
| `solic_compra.PRODUTO` | 0 | — | **1** |
| `solic_compra.LIG_ID_COTACAO` | 4 | 5.254 | 0 |
| `solic_compra.DATA_EXPEC_RECEB` | 2.805 com `0000-00-00` | 32 | — |
| `pro_cota.LIG_ID_SOLICITACAO` | 44 | 0 | 0 |
| `pro_cota.COTACAO` | 0 | — | 0 |
| `for_cota.ORCAMENTO` | 43 | — | 0 |
| `pedidos_nf.PEDIDO` (C) | 0 | — | **70** (pedido apagado pelo faturamento ou excluído) |
| `pedidos_nf.NF` (C) | 0 | — | 0 |
| `solic_servico.*` | tabela vazia | | |

Outros pontos:

- Nenhuma cotação tem duas solicitações do mesmo produto.
- Inconsistências de situação:
  - 136 solicitações `A` em cotações `EA` sem orçamento;
  - 4 solicitações (cotação 13) `A`, pedido 8919 `BM` com nota e `QTDE_FATURADA = 0`;
  - solicitação 7 com `QTDE_FATURADA` (10) maior que a pedida (5).
- Proposta de script (só com a aprovação, seguindo a regra de órfão = `NULL`):
  - `solic_compra.PRODUTO` órfão: a coluna é `NOT NULL DEFAULT 0` e a regra pede `NULL`. Recomendo deixar como está e só listar (1 registro). Mudar a coluna para aceitar nulo afeta o desktop (decisão 15).
  - `pedidos_nf.PEDIDO` órfão: **não mexer**. É a única ligação da nota ao pedido apagado pelo faturamento.
  - Índices novos (só leitura mais rápida, sem impacto no desktop): `for_cota (ORCAMENTO)` e `pro_cota (LIG_ID_SOLICITACAO)`.
- O front envia o que a API grava (`filial`, `solicitante`, `itens[]` com `tipo`, `produto`/`servico`, `quantidade`, `data_expec_receb`/`data_desejada`, `observacao`, `anexos_novos`): conferido no `principal.js` e em `criar()`.

## 6. Parâmetros do desktop envolvidos

| Parâmetro | Nível | Onde age | No catálogo? |
|---|---|---|---|
| `SOLIC_COMPRA_AUTOMATICA` | Empresa (`empresas`) | `NF.pas`: solicitação automática no faturamento de saída | Sim |
| `DECIMAL_PROD_QTDE_COMPRAS` | Empresa | `SolicCompra.pas` e `CadSolicCompra.pas`: casas da quantidade | Sim |
| `COD_PROD_OUTROS` | Sistema (`parametros`) | `CadSolicCompra.pas`/`RelSolicCompra.pas`: código digitado no produto (só desktop) | Sim, nos assuntos de cotação, acerto e transferência. Falta citar a solicitação no texto |
| `FORMULA_ESTOQUE_REAL` | Sistema | `SolicCompra.pas`: aba de estoque | Sim (já cita as solicitações) |
| `INDICE` | Sistema | `Cotacao.pas`: preço indexado ao gerar o orçamento | Conferir |
| `transacoes.SITUACAO_PEDIDO` (A/P/N) | Transação | `NF.pas`: atualiza a situação do pedido no faturamento | Cadastro de Transações, não é parâmetro. Explicar na wiki que o cálculo não depende dele |
| `transacoes.EXCLUIR_PEDIDO` | Transação | `NF.pas`: apaga o pedido ao finalizar | Idem. O cálculo usa `pedidos_nf` para não perder a nota |
| `APROVAR_ORCAMENTO_COMPRA_AUTOMA`, `DATA_PARCELAS_PEDIDO_COMPRA` | Sistema | Orçamento gerado pela cotação | Sim |

Nenhum parâmetro novo é necessário. Proposta opcional: "Data de atendimento da solicitação = data de entrada | data de emissão da nota", no nível do sistema (decisão 7). Recomendo fixar a data de entrada e não criar o parâmetro.

---

## 7. Decisões (com a recomendação)

1. **Valor da situação nova:** `C` – "Em compra". *Recomendo `C`*, usado só na API e nas telas.
2. **Gravar ou calcular:** *recomendo calcular na API* (opção B). A coluna do desktop não muda e a nota faturada no desktop é reconhecida sem alterar o desktop. Gravar `C` só depois de uma versão do desktop com as 5 units ajustadas.
3. **Situação gravada ao gerar o orçamento:** *recomendo manter `A`* (como o desktop), para a solicitação não ser oferecida de novo em cotação no desktop. A tela mostra "Em compra" pelo cálculo.
4. **Aviso ao solicitante:** *recomendo três avisos*:
   - "entrou no orçamento/pedido X" ao gerar;
   - "atendida pela nota N em dd/mm" pela rotina periódica (10 min, por empresa);
   - "voltou para aguardando: pedido X cancelado".
   - O aviso "atendida" de hoje, que sai na geração do orçamento, deixa de existir.
5. **Orçamento reprovado ou pedido cancelado:**
   - pela web, *recomendo devolver as solicitações para aguardando* (`W` + `LIG_ID_COTACAO = 0`) na mesma transação;
   - pelo desktop, mostrar "Aguardando (pedido X cancelado)" e liberar "Voltar para aguardando" (343.06), também em lote.
6. **Quando conta como atendida:** *recomendo* item totalmente faturado, pedido `FI` ou pedido apagado pelo faturamento. Faturamento parcial fica "Em compra" com "recebido X de Y". Pedido baixado (`BM`) **com** nota = atendida (data da última nota). `BM` **sem** nota = aguardando, com o aviso "pedido baixado sem entrada".
7. **Data de atendimento:** *recomendo `cad_nf.DATA_SAIDA_ENTRADA`* (data de entrada), ou `DATA_EMISSAO` se vazia. Com várias notas, a última.
8. **Solicitação ligada direto a um orçamento/pedido, sem cotação:** hoje não existe. Na engepad, 97% das atendidas não têm vínculo. *Recomendo, numa etapa seguinte*, a ação "Vincular a orçamento/pedido" na listagem: escolhe o pedido e o item do mesmo produto, e grava numa tabela nova só da web (`solic_compra_vinculo`: solicitação, orçamento, sequência, quem, quando). Sem ela, "Em compra" só aparece para quem usa a cotação.
9. **Filtro de situação:** *recomendo* um select com "Pendentes (aguardando + em compra)" como padrão, mais "Aguardando", "Em compra", "Atendidas", "Rejeitadas" e "Todas".
10. **Anexos no aplicativo:** *recomendo* fotos (câmera e galeria, já reduzidas) na 1ª etapa e PDF/arquivos com `file_picker` em seguida.
11. **Permissão para incluir sem consultar:** *recomendo* que `padroes`, `aguardando` e o novo `minhas` aceitem 343.02 (corrige também a web).
12. **Aplicativo, alcance:** *recomendo* criar e consultar as minhas (lista, detalhe com Compra/Faturamento) e deixar alterar, excluir e "em nome de outro" para depois. Junto com as requisições em "Minhas solicitações" ou separado: *recomendo separado* ("Minhas solicitações de compra"), porque as situações são diferentes.
13. **Entrada pelo aplicativo/API sem pedido:** o faturamento de entrada da API não liga a nota ao pedido. *Recomendo* registrar como pendência ("importar pedido de compra na entrada") e explicar na wiki que, nesse caso, a solicitação fica em compra até o pedido ser baixado ou faturado no desktop.
14. **Alterações no desktop:** *recomendo* registrar para o time Delphi, sem bloquear esta entrega:
    - `Cotacao.pas` filtrar `W` ao marcar `A`;
    - `ORCA_PED_COMPRA.pas` devolver as solicitações ao excluir ou cancelar;
    - `CadCotacao.pas` zerar `LIG_ID_COTACAO` só das `W`.
15. **Banco:** *recomendo* criar os índices `for_cota(ORCAMENTO)` e `pro_cota(LIG_ID_SOLICITACAO)`, só listar o produto órfão (1) e não tocar nos 70 `pedidos_nf` sem pedido.
16. **Solicitações antigas inconsistentes** (136 atendidas em cotações abertas): *recomendo* não corrigir por script. O cálculo as mostra como "Atendida" (marcada à mão), que é o que o banco diz. Se o usuário quiser, uma ação em lote "Voltar para aguardando" resolve.

## 8. Estimativa por etapa

| Etapa | Conteúdo | Estimativa |
|---|---|---|
| API | Função de cálculo (produto e serviço) na listagem, contagem, leitura, prévia e exportação; catálogos `COLUNAS`/`CAMPOS`; filtro `W,C`; blocos `compra`/`faturamento`; reprovar/cancelar devolvendo as solicitações; "Voltar para aguardando" com vínculo desfeito; rotina de aviso; `minhas` e permissões 343.02; índices (script); testes | 2 a 3 dias |
| Web | Filtro Pendentes; selo e linha da situação; colunas novas; cards Compra e Faturamento na visualização; seções da prévia; Mais ações; dados do demo | 1,5 a 2 dias |
| Aplicativo | Menu e atalho; formulário produto/serviço com anexos por foto; minhas solicitações e detalhe; permissões | 2 a 3 dias |
| Wiki | Revisão do post 5656 + post novo do aplicativo, com prints do demo | 1 dia |
| Vínculo direto sem cotação (decisão 8, opcional) | Tabela `solic_compra_vinculo`, ação na listagem, cálculo usando o vínculo | +1 a 1,5 dia |
| Desktop (opcional, time Delphi) | 3 correções da decisão 14 | fora desta estimativa |

---

## Aprovação (13/11/2026)

O usuário aprovou **todas as 16 decisões** como recomendado, inclusive a 8 (vínculo direto da solicitação com orçamento/pedido sem cotação, numa tabela só da web).

---

## 9. Implementação (API e SAX Web, 13/11/2026)

### 9.1 API

| Peça | Onde |
|---|---|
| Regra da situação calculada (SQL), textos, bloqueios e avisos | `services/compras/solicitacao_situacao.js` |
| Subconsulta com a situação (`SQL.calculada`: fatos do pedido e das notas, `sc`, `data_atendimento`) | `controllers/compra/solicitacao_compra_filtros.js` |
| Listagem (filtro pela calculada, padrão `pendentes` = W,C), leitura com `compra`/`faturamento`, "minhas", anexo das minhas, 343.01 **ou** 343.02 em `padroes`/`aguardando`/`minhas` | `controllers/compra/solicitacao_compra.js` |
| Prévia, "Voltar para aguardando" (desfaz vínculos), exclusão bloqueada em compra/atendida pela nota, aviso "entrou no orçamento" ao gerar pela cotação | `controllers/compra/solicitacao_compra_acoes.js` |
| Vincular / desvincular / candidatas, devolução ao reprovar/cancelar pela web, vínculo pela Necessidade de compra | `controllers/compra/solicitacao_compra_vinculo.js` |
| Reprovar (`orcamento_compra.js`) e cancelar (`orcamento_compra_acoes.js`) devolvem as solicitações na mesma transação | |
| Necessidade de compra: `vincular_solicitacoes` em `POST /necessidade_compra/orcamentos` | `controllers/compra/necessidade_compra_acoes.js` |
| Rotina de 10 minutos "atendida pela nota N" (avisa uma vez, guarda em `solic_compra_aviso`; atendidas há mais de 7 dias são gravadas sem aviso) | `services/compras/solicitacao_aviso_cron.js` (registrada em `app.js`) |
| Tabelas só da web (criadas também pela API se faltarem) | `services/compras/solicitacao_estrutura.js` |
| Script | `scripts_banco/script_solicitacao_em_compra.sql` e `scripts_banco/versao_sax/script_solicitacao_em_compra.sql` |
| Testes | `test/compra/solicitacao_situacao.test.js` e `test/integracao/solicitacao_em_compra.dourado.js` |

Escolhas feitas na implementação:

- O cálculo vale para produtos e serviços (serviço: vínculo direto ou `solic_servico.LIG_ID_ORCAMENTO`, itens em `ser_comp`, quantidade da nota em `mvto_servicos`).
- As notas vêm só de `pedidos_nf` (`COMP_VEND = 'C'`); o *fallback* `cad_nf.PEDIDO` não entra no cálculo (sem índice e não usado pelo faturamento do desktop para pedido de compra).
- "Voltar para aguardando" e a devolução pela web gravam `W`, `LIG_ID_COTACAO = 0`, apagam o vínculo direto e soltam o item da cotação (`pro_cota.LIG_ID_SOLICITACAO = 0`, o que o desktop já faz ao excluir a cotação). Sem isso, uma solicitação marcada à mão como atendida depois do cancelamento continuaria aparecendo como "pedido X cancelado". Na cotação ainda em aberto sem orçamento para o item, a solicitação continua ligada a ela.
- Vincular grava `SITUACAO = 'A'` (como a cotação, decisão 3); desvincular volta para `W`.
- Excluir solicitação em compra ou atendida pela nota passa a ser recusado (409), como já era com a cotação.
- Baixar o pedido pela web (`BM`) não devolve a solicitação automaticamente: o cálculo mostra "pedido X baixado sem entrada" e "Voltar para aguardando" fica liberado.
- A web não exclui orçamentos de compra; a devolução vale para reprovar e cancelar.

### 9.2 Endpoints para o aplicativo (todos com 343.01 **ou** 343.02)

| Método e rota | Corpo / parâmetros | Resposta |
|---|---|---|
| `GET /solicitacoes_compra/padroes` | — | `filial`, `empresas[{codigo,nome,decimais_quantidade}]`, `solicitante{codigo,nome}`, `hoje`, `permissoes{novo,outro,...}` |
| `GET /solicitacoes_compra/aguardando` | `produtos=1,2`, `excluir`, `servicos=3`, `excluir_servico` | `data[]` (produtos) e `servicos[]` aguardando |
| `POST /solicitacoes_compra` | `{ filial, solicitante, itens: [{ tipo:'P', produto, quantidade, data_expec_receb, observacao } \| { tipo:'S', servico \| descricao_livre, quantidade, unidade, escopo, local_execucao, setor, centro_custo, data_desejada, observacao, anexos_novos:[{ nome:'foto.jpg', conteudo:<base64>, enviar_fornecedor }] }] }` (exige 343.02; outro solicitante 343.07) | 201 `{ chaves, codigos, servicos, message }`; 422 `{ erros[] }` |
| `GET /solicitacoes_compra/minhas` | `situacao` (`pendentes` padrão, `todas`, `W,C,A,R`), `tipo`, `texto`, `offset`, `limit` (até 100) | `{ total, data[] }` com `situacao_calculada`, `compra`, `atendimento`, `linha_situacao`, `aviso_compra` |
| `GET /solicitacoes_compra/minhas/:chave` | `P-123`/`123`/`S-12` | solicitação + `compra`, `faturamento[]`, `anexos[]` (serviço); 404 se não for do usuário |
| `GET /solicitacoes_compra/minhas/:chave/anexo/:anexo` | — | o arquivo (foto, PDF...) |

Fotos: vão em `anexos_novos` (base64, `jpg`, `jpeg`, `png`, `webp` ou `gif`, até 5 arquivos de 5 MB por solicitação de serviço). A solicitação de produto não tem anexo (igual à web).

### 9.3 SAX Web

Listagem com o filtro "Pendentes" (select comum), selo "Em compra" (`badge-primary`, em `telas_nova.css`), colunas "Orçamento/pedido" e "Previsão de entrega" (padrão) e, no seletor de colunas, tipo, situação e fornecedor da compra, "Recebido (X de Y)", nota de entrada e "Atendida em"; exportação com as colunas novas; "Voltar para aguardando (N)" no menu das marcadas; aviso "pedido X cancelado" na linha. Prévia e visualização com os blocos Compra (com "Vincular a orçamento/pedido" e "Desvincular") e Faturamento. Busca de orçamento/pedido compartilhada em `public/dist/js/helpers/buscas/orcamento_compra.js`. Necessidade de compra: caixa "Vincular as solicitações de compra aguardando destes produtos aos orçamentos" (marcada).

## 10. Pendências registradas

- **Decisão 13 — entrada sem pedido:** o faturamento de entrada da API (`services/financeiro/faturamento_entrada.js`, usado pelo aplicativo) não liga a nota ao pedido de compra (não grava `pedidos_nf` nem `QTDE_FATURADA`). Nesse caso a solicitação fica "Em compra" até o pedido ser faturado ou baixado no desktop. Pendência: "importar pedido de compra na entrada" da API/aplicativo.
- **Decisão 16:** as 136 solicitações atendidas em cotações abertas (engepad) não foram corrigidas por script; aparecem como "Atendida" (marcada à mão). "Voltar para aguardando" em lote resolve, se o usuário quiser.
- Atendida à mão não mostra data de atendimento (o histórico mostra quando foi marcada).
- Aplicativo e posts da wiki (5656 revisado e "SAX App: solicitações de compra"): próxima etapa.
- O aviso "atendida pela nota" depende da rotina agendada: o ambiente demo roda sem rotinas (`demo/sem-cron.js`).

## 11. Para o time Delphi (não obrigatório; o SAX Web funciona sem estas alterações)

| Unit | Onde | O que acontece | Correção sugerida |
|---|---|---|---|
| `VENDAS/Cotacao.pas` | linhas 474 a 477 (gerar orçamento: `Update solic_compra Set SITUACAO = "A" Where LIG_ID_COTACAO = ... And PRODUTO = ...`) | Marca "A" sem conferir a situação de antes: uma solicitação rejeitada (`R`) ligada à cotação vira atendida. | Acrescentar `And SITUACAO = "W"` ao `Where`. |
| `VENDAS/ORCA_PED_COMPRA.pas` | `btnExcluirClick` (linha 4177; `for_cota.ORCAMENTO = 0` na linha 4273 e `cad_cota.SITUACAO = "EA"`) | Ao excluir o orçamento, a cotação volta a "em aberto", mas as solicitações continuam "A" (atendidas) e ligadas à cotação. | Antes de zerar `for_cota.ORCAMENTO`, devolver as solicitações dos itens desse orçamento: `Update solic_compra Set SITUACAO = "W", LIG_ID_COTACAO = 0 Where SITUACAO = "A" And CODIGO In (Select LIG_ID_SOLICITACAO From pro_cota ...)` e `pro_cota.LIG_ID_SOLICITACAO = 0` (o mesmo que a API faz). |
| `VENDAS/ORCA_PED_COMPRA.pas` | `Cancelar1Click` (linha 6307; `SITUACAO = "CA"` na linha 6361) e `ReprovarCtrlR1Click` (linha 5430; `SITUACAO = "RE"` na linha 5451) | Cancelar ou reprovar pelo desktop não mexe na solicitação; o SAX Web mostra "Aguardando · pedido X cancelado" e o usuário precisa usar "Voltar para aguardando". | Mesma devolução do item acima, na mesma transação do cancelamento/reprovação. |
| `VENDAS/CadCotacao.pas` | linha 1299 (`Update solic_compra Set LIG_ID_COTACAO = 0 Where LIG_ID_COTACAO = ...`, ao regravar a cotação) | Zera a ligação de **todas** as solicitações da cotação, inclusive as atendidas, e religa só as da lista; as atendidas perdem `LIG_ID_COTACAO` (o SAX Web acha o caminho por `pro_cota.LIG_ID_SOLICITACAO`). | Acrescentar `And SITUACAO = "W"`. |
| `SolicCompra.pas` / `RelSolicCompra.pas` | consulta e relatório | Mostram "Atendida" quando a web mostra "Em compra" (decisão 2). | Só se um dia a situação "C" passar a ser gravada: incluir "Em compra" na consulta e no relatório. |
