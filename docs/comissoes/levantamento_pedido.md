# Gerador de comissões sobre o pedido (344)

Data: 02/12/2026. Pedido do usuário: "pode seguir com o gerador sobre pedido", a continuação do Gerador de comissões sobre o faturamento já migrado (`levantamento_motor.md`).

Fontes:
- desktop `../newsax`, ramo develop: `Forms And Units/VENDAS/GeradorComisOrca.pas` (TForm_GeradorComisOrca), `VENDAS/FuncoesVendas.pas` e `uMenuSax.pas`;
- bases do servidor de testes, consultadas só para leitura;
- recortes copiados para o MySQL local para o teste dourado.

Decisões aprovadas em 02/12/2026: "1a, 3a, 9a, 12a, o resto ok".

## 1. O que o desktop faz

O menu abre o gerador com a permissão 344.01. Ele só funciona com o parâmetro "Comissão calculada sobre = Sobre o pedido" (`COMIS_ORC = S`; `uMenuSax.pas` 5532-5544). É o mesmo código que o desktop roda ao faturar um pedido, repetido para um período:

1. **Pedidos** (`ExibirDados`, 172):
   - Lista os pedidos com situação AP, AI, FP, FI ou BM e data de baixa no período.
   - O filtro de vendedor usa `vend_orca`.
2. **Comissão dos itens** (`btnGerarClick`, 423).
   - O cálculo de cada item é `ComissaoAutoFat` (442-790). A regra é procurada com transação, série e ICMS zerados.
   - O resultado vai para a tabela temporária `comis_orca` e, de lá, para `comis_gerorca` (1013) e para os totais de `vend_orca` (1035).
   - Antes de calcular, `VerificaVend_Orca` (316) troca o vendedor 0 pelo vendedor do cabeçalho quando o pedido tem um vendedor só.
3. **Passagem para as notas** (1070-1230):
   - Pega as notas de venda dos pedidos: `pedidos_nf` com COMP_VEND = V e transação que comissiona.
   - Copia para `comis_nf` os itens de `comis_gerorca` cujo produto (ou serviço) está na nota.
4. **Comissão da nota** (1230-1910):
   - Apaga `comis_ger` e as comissões não pagas de `comis_pgto` de cada nota.
   - Grava `comis_ger` com o código do pedido e `comis_pgto` por faturamento ou por parcela, com a liberação de `LIBER_COMIS`, e atualiza `vend_nf`.
5. **Devoluções** (`GeraComissaoFaturamento`, 1968; filtro em 2609):
   - Só com `COMISSAO_PEDIDO_FATURAMENTO = S`.
   - Recalcula pelo cálculo do faturamento as devoluções do período: nota não cancelada e transação de devolução que comissiona.

Ao faturar um pedido, `FuncoesVendas.pas` (`GeraComissaoOrcamento`, 17646, chamada em 8993; cópia proporcional em 2228) leva para a nota a comissão do item na proporção da quantidade separada. Por isso o gerador e o faturamento dão o mesmo valor quando nada mudou.

## 2. Uso nas bases (só leitura)

- 21 bases têm `COMIS_ORC = S`.
- Só rolmar2015, uniagro e kine2016 têm pedidos recalculados nos últimos 12 meses.
- Nas outras, a comissão do pedido só é gravada no faturamento.
- Os itens de comissão que apontam para pedidos excluídos (centenas de milhares numa das bases) só são lidos e ficam fora do cálculo.

## 3. Defeitos do desktop

| # | Defeito | Correção |
|---|---|---|
| P1 | Antes de gerar, apaga todas as comissões não pagas do período (inclusive de notas sem pedido e de vendedores fora do filtro) e não refaz essas. | Só as comissões não pagas das notas dos pedidos processados. |
| P2 | No faturamento parcial, cada nota recebe a comissão do item inteiro. | Cada nota recebe a parte faturada nela. |
| P3 | O item do pedido é ligado à nota pelo código do produto; o mesmo produto em dois itens duplica. | Parte por código dentro dos pedidos da nota, aplicada uma vez a cada item (ver 5.1). |
| P4 | Por parcela, a gravação não preenche o número da parcela e a chave única guarda uma parcela só por item. | Uma linha por parcela, com o número e o código dela. Confirmado no teste dourado: a kine2016 tem itens de serviço que sumiram do `comis_gerorca` do desktop, embora os totais de `vend_orca` estejam certos. |
| P5 | Em nota com comissão já paga, insere de novo. | Pedido com comissão paga numa nota não muda. |
| P6 | A aba "Lista de faturamento" tem datas de 2018 e o vendedor 4 fixos no código. | A lista mostra as devoluções reais do período. |
| P7 | Regras por transação nunca valem (transação e série zeradas). | Mantido como no desktop (decisão 3a). |
| P8 | Sem transação no banco. | Uma transação por pedido. |

## 4. Decisões aprovadas (02/12/2026)

| # | Assunto | Decisão |
|---|---|---|
| 1 | Tela | **(a)** Mesma tela do Gerador de comissões, com seletor "Pedidos / Faturamentos". O seletor começa conforme `COMIS_ORC`. Com "Sobre o pedido", o modo Faturamentos trata só as notas sem pedido e as devoluções. |
| 2 | Lista de pedidos | Situações AP/AI/FP/FI/BM. Período obrigatório pela data de baixa, até 366 dias. Filtros: vendedor, empresa (só as liberadas), situação da comissão e busca por número ou cliente. Mostra as notas de cada pedido. |
| 3 | Cálculo do item | O cálculo da API fiel ao desktop (`comissao_calculo/pedido.js`). **(a)** Transação e série zeradas, como o desktop. |
| 4 | Passagem para as notas | Pelo item do pedido, repartindo pela quantidade faturada em cada nota (P2 e P3). |
| 5 | Por parcela | Uma linha por parcela, com o número da parcela (P4). |
| 6 | Comissões pagas | Pedido ou nota com comissão já paga ao vendedor não muda; a tela mostra o motivo (P5). |
| 7 | O que apagar | Só as comissões não pagas das notas dos pedidos processados, uma transação por pedido, com auditoria (P1 e P8). |
| 8 | Devoluções | Com `COMISSAO_PEDIDO_FATURAMENTO = S`, a mesma geração processa as devoluções do período pelo motor do faturamento (P6). |
| 9 | Vendedor 0 | **(a)** Troca pelo vendedor do cabeçalho quando há um só, na transação e com auditoria. |
| 10 | Simular, gerar, exportar | Igual à tela atual. Segundo plano acima de 1.000 pedidos, simulação até 3.000, XLSX/CSV/PDF. |
| 11 | Recalcular no Gerenciador | Comissões de nota que veio de pedido (`comis_ger.COD_PED > 0`) recalculam pelo pedido quando `COMIS_ORC = S`. |
| 12 | Pedido gravado pela web ou pelo aplicativo | **(a)** Calcular a comissão do pedido ao gravar ou aprovar fica para uma etapa separada. |
| 13 | Permissão | 344.01, sem código novo. |
| 14 | Banco | Sem script de estrutura; os órfãos de `comis_gerorca` só são lidos. Texto de "Comissão calculada sobre" passa a citar o gerador da web. "Venda com mais de um vendedor (sobre o pedido)" já dizia que não age. |

## 5. Decisões de implementação

1. **Ligação do item do pedido com a nota.** A nota não guarda o item do pedido de onde veio (`mvto_produtos` só tem `VEIO_PED`).
   - A ligação é pelo código do produto ou serviço, dentro dos pedidos daquela nota.
   - Para cada código, a parte faturada é a quantidade da nota dividida pela quantidade pedida somada nos pedidos da nota, em unidade base (quantidade × fator), no máximo 1.
   - A parte vale para cada item do pedido com aquele código. O mesmo produto em dois itens não duplica (P3), e o faturamento parcial paga só a parte de cada nota (P2).
2. **Comissão a pagar da nota.**
   - Por faturamento: uma linha, com a liberação do motor do faturamento.
   - Por parcela: uma linha por parcela válida da nota, na proporção do valor (a última leva o resto), liberada pela parcela (AF, AP ou AC com cheques). Sem parcela, uma linha da nota, liberada.
   - Só recebem comissão os vendedores do pedido que também estão em `vend_nf`, como no desktop.
   - O ajuste de frete por parcela do desktop (`COBRANCA_FRETE`) não entra, como no motor do faturamento (D12).
3. **`comis_gerorca`.** Apaga e regrava só os itens P e S; as linhas de orçamento e parcela (tipos A e F) ficam. Itens com crédito ao cliente não são gravados, como no desktop.
4. **Pedido sem vendedores (`vend_orca` vazio).** Os pedidos gravados pela web ou pelo aplicativo não gravam `vend_orca` (ver decisão 12). O desktop não gera comissão para eles.
   - O motor pula esses pedidos com o motivo "sem vendedor" e não toca nas notas deles. Sem esse cuidado, as comissões dessas notas, gravadas pelo faturamento, seriam apagadas.
   - Confirmado pelo usuário em 02/12/2026.
5. **Notas do pedido.**
   - Cancelada ou denegada: as comissões não pagas saem.
   - Data inválida: fica como está.
   - Crédito de regra já usado numa baixa: o pedido inteiro fica "bloqueado" e o lote segue.
6. **Código.**
   - `services/vendas/comissao_motor/pedido.js`: orquestração, transação, gravação e auditoria.
   - `pedido_dados.js`: leitura.
   - `pedido_calculo.js`: partes puras.
   - A gravação da nota (`limpar`/`gravar`) é a do motor do faturamento, que passou a gravar o código do pedido em `comis_ger`.
   - Testes em `test/vendas/comissao_motor_pedido.test.js`.

## 6. Teste dourado (parte a)

O teste roda o motor gravando nos recortes locais e compara com o que o desktop gravou: `comis_gerorca` por item, `vend_orca` por vendedor e `comis_pgto` por nota e vendedor.

| Base | Recorte | Pedidos | Notas | `vend_orca` igual | `comis_pgto` igual | Explicação das diferenças |
|---|---|---|---|---|---|---|
| kine2016 (por parcela, AP) | 2 meses | 191 | 139 | 191 de 191 | 139 de 139 | 5 itens de serviço que o desktop perdeu no `comis_gerorca` (P4). |
| uniagro (por faturamento, AF) | 2 meses | 466 | 484 | 455 de 466 | 383 de 431 | 46 notas cuja última gravação no desktop foi pelo cálculo da nota, sem o pedido (`comis_ger.COD_PED = 0`): o gerador do desktop também as sobrescreveria. 3 diferenças só de base com comissão zero. `vend_orca`: centavos do arredondamento por parcela da gravação do pedido no desktop, e 2 pedidos com percentual diferente porque a regra de comissão mudou depois. Diferença total da comissão a pagar: R$ 1,23. |
| rolmar2015 (por faturamento, AF, devoluções ligadas) | 1 mês | 3.898 | 3.895 | 3.887 de 3.898 | 3.562 de 3.593 | 19 notas gravadas pelo desktop pelo cálculo da nota (venda compartilhada dividida de outro jeito); 2 notas com vários pedidos e 9 pedidos com diferença de R$ 0,02 a R$ 0,05 no total do vendedor (arredondamento do desktop). Diferença total da comissão a pagar: R$ 0,36. |

Os totais do vendedor (no pedido e na nota) somam os valores sem arredondar e arredondam no fim, como o desktop. Somando os valores já arredondados, a rolmar2015 tinha o dobro de diferenças de centavos.

Uma segunda rodada sobre o que acabou de ser gravado dá diferença zero nas três bases, ou seja, a gravação é idempotente. Para isso, a nota com mais de um pedido usa, de todos os pedidos, os valores já gravados (arredondados) da comissão do pedido: sem isso, o resultado mudava 1 centavo conforme a ordem em que os pedidos eram processados.

As devoluções do período (decisão 8) passam pelo motor do faturamento, já conferido no dourado do faturamento (`levantamento_motor.md`, seção 8).

Itens com comissão zero aparecem com base diferente (o desktop gravava a base mesmo sem regra). Isso não altera nenhum valor a pagar.

## 7. Etapa 2: rotas e tela (02/12/2026)

- API: `GET /comissao_gerador/pedidos` (pedidos AP/AI/FP/FI/BM pela data de baixa, até 366 dias, empresas liberadas, vendedor, situação da comissão e busca; totais e quantidade de devoluções do período), `POST /comissao_gerador/pedidos/simular` e `POST /comissao_gerador/pedidos/gerar` (acima de 1.000 em segundo plano, com aviso no sino). Controller `controllers/vendas/comissao_gerador_pedido.js`, testes em `test/vendas/comissao_gerador_pedido.test.js`.
- Com a comissão sobre o pedido, `GET /comissao_gerador` (modo Faturamentos) traz só as notas sem pedido e as devoluções (decisão 1).
- Recalcular do Gerenciador (`POST /comissao_gerador/simular|gerar` com `comissoes`): com a comissão sobre o pedido, troca as notas pelos pedidos delas e vai pelo cálculo do pedido; nota sem pedido e devolução seguem pelo motor do faturamento (decisão 11).
- Tela: seletor Pedidos/Faturamentos (só aparece com a comissão sobre o pedido; Pedidos é o modo inicial e fica guardado com os filtros), grid própria de cada modo, "Baixa de" no lugar de "Saída de", simulação por pedido com as notas e a seção de devoluções, e exportação XLSX/CSV/PDF do modo Pedidos.

## 8. Etapa 3: demo, testes e ajuda (03/12/2026)

- Demo: `demo/dados/comissoes_pedido.js` (pedidos faturados como o desktop deixa: situação, data de baixa, vínculo com a nota, parcelas e vendedor na nota; comissão gravada a 4% contra a regra de 5%, faturamento parcial, comissão paga, baixa sem nota e pedido sem vendedor) e liga a comissão sobre o pedido no demo. O faturamento de pedidos só existe no desktop, por isso os dados são gravados direto.
- Conferido na tela (desktop e 390px) contra o demo; gravar e simular de novo dá diferença zero. Testes de tela do Gerador e do Gerenciador verdes.
- Simulação: pedido sem nota mostra a comissão dos itens do pedido.
- Post 8410 revisado (seção 3, Recalcular, Pontos de atenção) e novidade `novidades/2026-12-03-gerador-comissoes-pedido/`.

## 9. Pendências

- Quem confere os valores da rolmar2015 no teste dourado.
- Decisão 12 (etapa separada): a gravação do pedido pela web e pelo aplicativo passar a gravar `vend_orca` e a comissão do pedido. Levantamento e decisões de 03/12/2026 em `gravacao_pedido.md`.
