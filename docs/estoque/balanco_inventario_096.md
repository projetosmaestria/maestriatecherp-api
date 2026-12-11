# Inventário a partir do balanço e Movimentação de produtos do inventário (096)

- **Data:** 10/12/2026
- **Pedido:** "faça o levantamento do inventário 096", depois "todas as recomendadas, sem chamado: refatoração".
- **Fontes:** desktop `../newsax` (ramo develop): `Forms And Units/VENDAS/BALANCOS.pas`, `Forms And Units/_Shared/CadInventario.pas`, `Forms And Units/CONTABIL/RelMov_Inventario.pas`; base de testes e demo consultadas só para leitura.
- **Situação:** decisões aprovadas em 10/12/2026 (todas as recomendadas) e implementadas no ramo `tarefa/balanco-inventario-096` (api, saxweb3.0 e newsax).

## 1. O que já estava no SAX Web

O cadastro de Inventários (096), a Correção inventário SPED e a Posição do estoque inventariado já tinham sido migrados. Faltavam duas peças: criar o inventário a partir do balanço (ficou de fora na decisão 17 do balanço, `balanco.md`) e o relatório de movimentação dos produtos do inventário (item d058 do artefato, só no menu).

## 2. Levantamento do desktop

### A. Criar inventário a partir do balanço

Duas ações do menu de contexto da tela de Balanços, só para supervisor e só com o balanço encerrado. As duas abrem a janela da geração do inventário (`TCad_Inventario` com `bBALANCO = True`, sem os tipos de produto):

- **"Criar inventário deste balanço"** (`BALANCOS.pas:1197`): grava todos os produtos do cadastro com quantidade zero e, por cima (`REPLACE`), a soma da contagem do balanço (`SUM(DIGIT)`) e a média do custo (`AVG(CUSTO)`).
- **"Criar inventário retroativo"** (`BALANCOS.pas:444`): parte da contagem do balanço e desfaz as notas fiscais entre a data final escolhida (exclusive) e o encerramento (inclusive): série que gera estoque, transação que não é de industrialização, item de nota não cancelado, CFOP marcado para o inventário. Custo fiscal (`DADOS.pas` `CustoFiscal`, médio ou último) vezes o multiplicador.
- A ligação com o balanço fica só no log ("A PARTIR DO BALANÇO - Cód. N"); `inventarios` não tem coluna para isso.

### B. Movimentação de produtos do inventário (`RelMov_Inventario.pas`)

Sem permissão no desktop. Filtros: empresa, data limite, produto ou todos, situação (todas, negativo, positivo), ordem e modo de impressão (matricial ou Excel). Parte do último inventário não aberto antes da data (`ExibirDados`, linha 470); para cada produto, lista as notas do período (`ExibirMovimentos`, linha 523) com data, custo fiscal (`mvto_custo_inventario`), quantidade, E/S, setor, tipo, documento, CFOP e responsável, com o saldo anterior, o do movimento e o atual. "Gerar custos do inventário" recalcula o custo nota a nota.

### C. Defeitos do desktop

1. "Deste balanço" e "retroativo" deixam escolher qualquer empresa; o balanço é do setor de uma empresa.
2. As duas ações usam só a contagem (`DIGIT`) e ignoram a recontagem.
3. "Deste balanço" grava todos os produtos do cadastro com zero, inclusive serviços.
4. Um balanço cobre um setor; numa empresa com vários setores o inventário sai só com o setor contado.
5. "Deste balanço" sugere hoje como data final, mas a contagem é do encerramento.
6. Sem transação: um erro no meio deixa o inventário aberto e pela metade.
7. O retroativo cria a tabela temporária num laço que só para quando dá certo; erro que não seja "tabela já existe" trava o sistema.
8. No relatório, o cálculo de custos calcula o valor e descarta; não há PDF.
9. Fora do escopo (aviso): a geração do inventário junta as diferenças do K280 às notas pelo número do inventário.

### D. Revisão do banco

`inventarios` (PK `ID`, única `CODIGO`+`FILIAL`, FK da empresa) e `itens_inventario` (única `FILIAL`+`INVENTARIO`+`PRODUTO`, FK da empresa). Nenhuma coluna liga o inventário ao balanço. O balanço é de um setor e a empresa vem de `setores.FILIAL`. A base de testes não tem log de inventário criado a partir de balanço (rotina pouco usada). Sem mudança de estrutura.

## 3. Decisões aprovadas (10/12/2026)

| # | Decisão | Resposta |
|---|---|---|
| 1 | Onde fica | "Criar inventário (Contábil)" no Mais ações do balanço encerrado (listagem, prévia e tela do balanço) e a opção "Gerar a partir de: Balanços encerrados" em Inventários > Novo |
| 2 | Permissão | 096.02 (Novo) mais 088.01 (consultar balanços), nos dois lados |
| 3 | Empresa | A do setor do balanço (corrige o defeito 1) |
| 4 | Quantidade | A que valeu no encerramento: recontagem quando há, senão contagem, na unidade base (× fator da unidade do setor) (corrige o 2) |
| 5 | Quais balanços | Vários balanços encerrados da mesma empresa, somados por produto; só produtos com quantidade ≠ 0 (corrige o 3 e o 4) |
| 6 | Data final | Sugere o encerramento; anterior aplica o retroativo; posterior é recusada (as duas ações viram uma; corrige o 5) |
| 7 | Custo | "Custo do balanço" (padrão), custo médio fiscal ou último custo fiscal, com multiplicador; o fiscal pela rotina da geração |
| 8 | Bloqueios | Os da geração (um aberto por empresa, nenhum com erro, data depois do último), numa transação (corrige o 6 e o 7) |
| 9 | Lote e série | Somados por produto |
| 10 | Ligação com o balanço | Sem mudança no banco; a origem vai para a auditoria, o log e o histórico |
| 11 | Movimentação | Nesta tarefa, como etapa 2 |
| 12 | Formato | Padrão da Posição do estoque inventariado: filtros na tela, inventário base e período, grid por produto (inventário, entradas, saídas, saldo) com as notas num detalhe, exportação XLSX/CSV/PDF |
| 13 | Permissão do relatório | 096.05 |
| 14 | "Gerar custos" | Não entra (o custo fiscal é gravado na geração e no "Corrigir custos") |
| 15 | Desktop | Corrigir os defeitos 1, 2, 6 e 7 do `BALANCOS.pas` |
| 16 | Entrega | Ramo `tarefa/balanco-inventario-096`, posts 9186 e 9069 revisados, post novo da Movimentação, novidade e artefato |

Pergunta em aberto respondida: o serviço de geração do inventário (`services/contabil/inventario.js` e `inventario_custo.js`) foi tocado só para expor o que a nova origem reaproveita (`bloqueiosDaGeracao`, `custosDoLote`, `custosDosProdutos`, `filtroNotas`, `JUNCOES`), sem mudar o cálculo.

## 4. Diferenças em relação ao levantamento (descobertas na implementação)

1. **Produto repetido em vez de "um balanço por setor"** (decisão 5): no demo, o mesmo setor tem balanços por grupo de produtos (ex.: Depósito/Cimento e Depósito/Registros). "Um por setor" impediria somá-los. A regra passou a ser: o mesmo produto não pode estar em dois balanços marcados do mesmo setor (contaria duas vezes); a API responde 422 listando os produtos e os balanços. No retroativo, cada balanço desfaz só as notas do seu setor e dos seus produtos.
2. **Data final com vários balanços** (decisão 6): vai até o encerramento **mais antigo** dos marcados (não o mais recente): a data é a dos estoques, e passar do encerramento de um balanço exigiria somar as notas depois dele, o que a decisão recusa. Os mais novos ficam retroativos até a data escolhida.
3. **Quantidade das notas no retroativo**: `mvto_produtos.QUANTIDADE` já está na unidade base; a primeira versão multiplicava de novo pelo fator da nota (corrigido antes do envio, com teste).

## 5. Implementação

- **API:** `services/contabil/inventario_balanco.js` (regras, preparo, validação e geração), rotas `GET /contabil_inventario/balancos`, `GET /contabil_inventario/balancos/preparar` e `POST /contabil_inventario/balancos` (controller `contabil/inventario.js`); `services/contabil/movimento_inventario.js` + `controllers`/`routes/contabil/movimento_inventario.js` (`GET /contabil_movimento_inventario`, `/notas`, `/opcoes`). Testes: `test/contabil/inventario_balanco.test.js` e `movimento_inventario.test.js`.
- **SAX Web:** opção "Balanços encerrados" no Novo inventário (`accounting/inventories/form/balancos.js` e `principal.js`, aberto pelo balanço com `?balancos=`); item "Criar inventário (Contábil)" no Mais ações do balanço; tela `accounting/inventory_movement` (controller `Inventory_movement`, exportação com o PDF por produto; acima de 1.500 notas o PDF sai resumido por produto, porque o Dompdf não comporta milhares de linhas).
- **Desktop:** `BALANCOS.pas` (empresa do setor, recontagem, transação com remoção do inventário em erro, retroativo numa consulta só, sem tabela temporária) e `CadInventario.pas` (empresa fixa no modo balanço).
- **Demo:** balanço Depósito/Cimento e argamassa encerrado antes do de Registros (`demo/dados/balancos.js`), para o inventário a partir de dois balanços do mesmo setor.

## 6. Pendências

- Desktop: compilar e testar as correções do `BALANCOS.pas` (sem testes automáticos no desktop). Os defeitos 3 e 5 ficaram como estão no desktop (a web já os evita).
- O desktop ainda grava a contagem sem o fator da unidade do setor (o SAX Web converte); não entrou nas correções aprovadas.
