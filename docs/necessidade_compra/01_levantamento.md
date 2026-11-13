# Necessidade de compra no SAX Web — levantamento e proposta

Data: 12/11/2026. Este documento só levanta e propõe. Nada foi alterado em código, banco ou desktop.

Pedido: "desenvolva o recurso necessidade de compra verificando como base o desenvolvido para o desktop, melhorando os recursos disponíveis e deixando o mais simples possível".

Fontes:
- Desktop: `/Users/rodneyfarias/newsax/Forms And Units`, ramo develop, arquivos latin1. As linhas citadas são do arquivo original; a conversão para UTF-8 não muda a numeração.
- Banco: engepad no MySQL local (Docker `mysql56`). Só foram feitas consultas de leitura e contagens; nenhum dado de cliente foi copiado.
- API e SAX Web: estado atual.

---

## 0. Resumo

- **No desktop há três telas com o nome "necessidade":**
  - **Necessidades de compra** (`VENDAS/NecCompra.pas`, permissão 060.01). É a tela principal e a que este documento propõe trazer.
  - **Transferência Necessidade de Compra** (`VENDAS/uTransferenciaNecessidadeCompra.pas`, 060.02). Compara dois setores e transfere o saldo de um para o outro.
  - **Necessidade de Compra para Produção** (`_Shared/u_necessidadecompra.pas`, menu do módulo Compra, sem permissão). Explode a estrutura dos produtos a produzir.
- **Como o desktop calcula:**
  - Para cada produto ativo, monta uma tabela temporária por usuário (`nec_comp`) com estoque, montando, comprado, compondo montagem, vendido, empenho e produzindo.
  - Calcula o "giro": a média de até 4 intervalos de saídas (faturamento ou pedidos).
  - Combina tudo numa fórmula ligada por caixas de marcar. A margem, o arredondamento de fração, o estoque máximo e o lote econômico são aplicados no fim.
- **O resultado do desktop é difícil de explicar:**
  - Os sinais da fórmula são inconsistentes: sobra de estoque pode virar necessidade (item 1.12).
  - O giro fica na unidade de compra e o estoque na unidade base.
  - O estoque máximo limita a compra em vez do estoque.
  - O prazo do fornecedor não entra na conta.
  - "Produzindo" fica zerado quando não se escolhe produto.
  - Pedidos de venda abertos há anos inflam o "vendido".
  - Há uma consulta por produto e por intervalo, o que deixa a tela lenta.
- **Proposta: uma tela de listagem no padrão Fornecedores/Produtos em Compras > Necessidade de compra.**
  - Uma única conta, sempre a mesma: **estoque alvo − disponível projetado = falta**. A falta é arredondada para a unidade e a embalagem de compra.
  - O disponível projetado usa a **fórmula do estoque real** que o sistema já tem (`FORMULA_ESTOQUE_REAL`).
  - Cada número é clicável e mostra de onde veio.
  - Os itens selecionados viram, em lote:
    - solicitações de compra (343);
    - uma cotação (029);
    - orçamentos de compra separados por fornecedor (027);
    - uma transferência entre setores em aberto (053), quando outro setor tem sobra.
- **Cálculo na API, sem tabela temporária:**
  - Um serviço puro testável (`services/compras/necessidade_compra.js`).
  - Consultas agregadas, reaproveitando `estoqueReal.calcularPosicao` e uma única consulta de consumo agrupada por produto e mês.
- **Permissões e parâmetros:**
  - Nenhum código de permissão novo: usa o **060** (.01 e .02) e as permissões das telas de destino.
  - Nenhuma tabela nova. Os parâmetros do desktop entram no catálogo.
- **Esforço:** 4 etapas, cerca de 7 a 9 dias. A seção 5 traz 22 decisões e 6 perguntas.

---

## 1. Desktop

### 1.1 Telas, menus e permissões

| Tela | Fonte | Onde abre | Permissão |
|---|---|---|---|
| Necessidades de compra | `VENDAS/NecCompra.pas` (3.930 linhas) / `.dfm` | `uMenuSax.pas:4696` e `u_menucompra.pas:1379` | `060.01` "Acessar" |
| — chamada pela Cotação | `VENDAS/CadCotacao.pas:1871` (`btnNecCompraClick`) | botão na cotação; "Enviar" joga os itens na cotação aberta | (a da cotação) |
| — chamada pelo Pedido de compra | `VENDAS/CadOrdemCompras.pas:5519` (`CreatePedidoCompra`) | botão no pedido; "Enviar" devolve `cdsEnvio` (produto e quantidade) e lança os itens no pedido | (a do pedido) |
| — chamada pela O.S. de equipamentos | `VENDAS/CadOrdemServicoEquipamentos.pas:1294` | botão | — |
| Transferência Necessidade de Compra | `VENDAS/uTransferenciaNecessidadeCompra.pas` (3.546 linhas) | `u_menucompra.pas:1242` | `060.02` "Acessar Transferência De Estoque" |
| Necessidade de Compra para Produção | `_Shared/u_necessidadecompra.pas` (`TFRM_NecessidadeCompraProducao`) | `u_menucompra.pas:960` | **nenhuma** |
| Versão antiga | `VENDAS/NecCompraOld.pas` | `uMenuSax.pas:4003` (`mmNecessidadeCompra_Old`) | — |

- **`Resources/Permissoes/PERMISSOES.xml:696`:** `<Chave Item="060">`, com o nome "Relatorios - Necessidades de compra", a função 1 "Acessar" e a função 2 "Acessar Transferência De Estoque".
- **Árvore:** em `VENDAS-TREEVIEW.TRV:115`, grupo **Compra**, a linha `060 - Necessidade de compra` vem depois de 027 Orçamentos, 028 Pedidos, 029 Cotação e 343 Solicitações. Também aparece em `SHOPPING-VENDAS-TREEVIEW.TRV:95`.
- **Outra rotina:** "335 - Necessidades de montagem", no grupo Montagem, é diferente e fica fora deste levantamento.
- **Permissões ligadas, para usar na web:**
  - `009.11` Visualizar custos
  - `027.02` Novo orçamento de compra
  - `027.15` "Gerar Compras Automáticas"
  - `029.02` e `029.03` Cotação: novo e alterar
  - `343.02` Nova solicitação
  - `053.02` Nova transferência; `053.06` e `053.11` Efetuar

### 1.2 Fluxo do usuário (Necessidades de compra)

A tela tem duas abas, "Filtros" e "Resultados".

1. **Abre na aba Filtros** (`FormShow`, `NecCompra.pas:592`):
   - empresa "(Todas)";
   - 4 intervalos já preenchidos com os 3 meses anteriores e o **mês corrente** (`:656-666`);
   - "Giro", "Vendido" e "Considerar zerados" marcados;
   - "Comprado" marcado quando o parâmetro da empresa `CONSID_COMPRAS = 'S'` (`:638`).
2. **O usuário escolhe** a base do estoque e os filtros (1.3) e marca o que entra na conta (1.4).
3. **Filtrar** (`btnFiltrarClick`, `:1078-2294`):
   - grava `nec_comp`;
   - calcula e preenche a grade "Resultados", com caixa de marcar por linha (`:2285`);
   - apaga `nec_comp` no fim (`:2276-2281`).
4. **Na grade o usuário pode:**
   - marcar ou desmarcar linhas;
   - **Alterar necessidade** (menu do botão direito, `:2900`): só troca o número na grade;
   - **Detalhes** (`:3058`): abre uma janela com consumo, gráfico e abas de solicitações, histórico e pedidos.
5. **Ações sobre os marcados:**
   - **Enviar** (`SpeedButton2Click`, `:2477`) leva os itens à **cotação**. A tela de cotação fica aberta com os produtos e os fornecedores de `for_prod`, preenchidos com o `ULT_CUSTO` de cada par.
     - Quando a tela foi aberta pelo pedido de compra, os itens vão para o **pedido** (`:2486-2530`) e o botão de solicitação some (`:826`).
   - **Solicitação de Compra** (`:2348`): grava uma solicitação (343) por item com necessidade maior que zero.
     - A empresa é obrigatória.
     - Avisa quando já existe solicitação aguardando (`W`) para o produto.
   - **Atualizar estoque mínimo** (`:2921`): grava `cad_prod.ESTOQUE_MIN = giro × %` dos marcados e registra no `LOG` tipo 5.
6. **Saída:**
   - **Exportar** para Excel (`:834`);
   - **Relatório** em texto (`:3268`) ou HTML (`:2780`), escolhendo as colunas;
   - **Imprimir** em FastReport `relatorioNecCompra.fr3` (`:2296`), via tabela `nec_comp_rel` (`GerarNecCompRel`, `:3479`), agrupando por marca, grupo ou subgrupo. A tabela é apagada ao fechar (`:2740`).

### 1.3 Filtros

| Filtro | Controle | Efeito (linha) |
|---|---|---|
| Empresa | `cmbEmpresa` | Só carrega as listas de transações (`cmbEmpresaChange`, `:3844`) e é a filial da solicitação. **Não filtra o estoque.** |
| Base do estoque | `ComboBox1`: ESTOQUE ATUAL / ESTOQUE GERAL / SETORIZADO | Atual: setores com `EST_ATUAL='X'`. Geral: todos. Setorizado: lista `edtSetor`, obrigatória (`:1097`, `:1278-1282`). Sempre com `setores.CONSIDERAR_NECESSIDADE_COMPRA='S'` (`:1276`). |
| Produtos | grade de produtos | lista de códigos (`:1157`) |
| Grupo ou subgrupo | `edtGrupo` + rádio | `:1165` |
| Marca ("Editora" quando `SISTEMA='L'`) | `edtMarca` | `:1177`, `:641` |
| Tipo de produto | lista: consumo, montagem, construção/reforma, acabado, revenda (o índice é o `cad_prod.TIPO`) | `:1125-1139` |
| Fornecedor + modo | `ComboBox6`: "Fornec. do produto" (`for_prod`) / "Último fornecedor" (`cad_prod.ULT_FORNECEDOR`, ou `for_prod` quando ele é 0) | `:1147-1232`. Respeita a lista de fornecedores do colaborador (`FORNECEDOR_COLABORADOR` L/B, `:462-481`). |
| Vendedor | `edtCodVende` | `cad_nf.VEND1` ou `cad_orca.VENDEDOR` no giro (`:1873`, `:1955`) |
| Giro sobre | Faturamentos / Pedidos | `:1856-1960` |
| Transações e outras transações | listas marcáveis (V, P, D-E e O-S) | só no giro por faturamento |
| 1º a 4º intervalo | datas + marcar | média dos marcados |
| Desconsiderar o que não movimentou estoque | `cbxDesconsiderar` (marcado) | ignora `ENT_SAI='X'` |
| Considerar movimentos de acerto | `cbxConsiderarAcertos` | inclui `TIPO 'A'` nas saídas |
| Comprar para (dias) | `edtComprarDias` | 1.4 |
| Considerar frações abaixo de | 0 / 0,25 / 0,5 / 0,75 / 1 | arredondamento |
| Margem de segurança % | `edtMargemSeguranca` | multiplica a necessidade |
| Considerar necessidade zerada | marcado | lista também os itens sem necessidade |

### 1.4 Como o desktop calcula

Os componentes são gravados em `nec_comp`, um produto por linha e por usuário:

| Componente | Origem | Linhas | Observações |
|---|---|---|---|
| Universo | `cad_prod.ATIVO='S'` + filtros; um INSERT por produto | `:1147-1263` | 7.224 inserts num banco como o da engepad |
| ESTOQUE | `SUM(prod_setor.ESTOQUE)` dos setores da base; um UPDATE por produto | `:1267-1358` | Sem conversão de unidade, sem `LIG_COD_REFERENCIA=0` e sem fator do setor |
| PRODUZINDO | `producao.producoes` com `SITUACAO='A'`, `SUM(QUANTIDADE)` | `:1360-1392` | **Defeito:** filtra só `PRODUTO in (0, lista da grade)`; sem produtos escolhidos fica sempre 0 |
| MONTANDO | `pro_lote` (QTDE − PRODUZIDO), `PEDIDO <= 0` | `:1396-1462` | |
| COMPRADO | `pro_comp`/`cad_comp` em `AI/AP/FP` com `APROVADO='A'`; saldo = max(separada, quantidade − movimentada) × fator; filtra pelo setor do pedido quando informado | `:1466-1538` | Mesmo critério da API (`movimentacao_estoque.js:65`) |
| RESERVADO ("compondo montagem") | `comp_lote` (QUANTIDADE − MONTADA) de lote aberto + `comp_orca` proporcional ao saldo do pedido | `:1542-1689` | |
| VENDIDO | `pro_orca`/`cad_orca` em `AI/AP/FP`, `APROVADO` em A/C/G/P; saldo × fator; `TIPO 5` negativo | `:1693-1765` | **Sem filtro de setor ou empresa e sem limite de data** |
| EMPENHO | `producao.ajuste_empenho` de produção aberta | `:1767-1823` | Usa QUANTIDADE quando nada foi utilizado nem perdido; senão usa utilizado + perdido. Parece invertido: deveria ser o que **falta** consumir |
| Intervalos (giro) | **Faturamento:** `mvto_produtos` TIPO F × `cad_nf.DATA_SAIDA_ENTRADA` × transações (saída soma, entrada subtrai) + saídas de produção P/PU/PP/PSD/PST (+A opcional). **Pedidos:** `pro_orca.QUANTIDADE` por `DATA_PEDIDO` | `:1856-2049` | **Uma consulta por produto e por intervalo**: até 4 × 7.224 consultas |
| Unidade de compra | intervalos ÷ fator da unidade padrão de entrada (`PADR_ENT='S'`) | `:2051-2064` | **Só o giro é convertido.** Estoque, comprado e vendido ficam na base: as unidades se misturam (283 produtos da engepad têm fator de entrada > 1) |
| Giro | média dos intervalos marcados (consumo mensal) | `:2067` | O intervalo 4 é o mês **corrente**, incompleto, e puxa a média para baixo |
| Consumo diário | giro ÷ 30 | `:2198` | |

**Fórmula** (`:2072-2158`), sendo que cada termo só entra se a caixa correspondente estiver marcada:

```
EST_REAL = [ESTOQUE_MIN] − [MONTANDO] − [COMPRADO] − [PRODUZINDO] − ESTOQUE + [RESERVADO] + [VENDIDO] + [EMPENHO]
se só o estoque entrou e não há giro → EST_REAL = 0                               (:2104)
NEC = 0
sem "estoque mínimo": se EST_REAL < 0 → NEC = −EST_REAL                           (:2116)
com giro e dias = 0: se NEC + EST_REAL < GIRO → NEC = NEC + GIRO − (NEC + EST_REAL)  (:2124)
com giro e dias > 0: NEC = EST_REAL + consumo_diário × dias; nunca negativo        (:2132)
sem giro e NEC = 0 → NEC = EST_REAL                                               (:2155)
NEC = NEC × (1 + margem%)                                                         (:2157)
oculta se NEC <= 0 e "zerados" desmarcado                                         (:2160)
não fracionável: sobe se a fração passar do limite, senão desce                  (:2217-2227)
se ESTOQUE_MAX > 0 → NEC = min(NEC, ESTOQUE_MAX)  ← limita a COMPRA, não o estoque (:2229)
se LOTE_ECONOMICO > NEC → NEC = LOTE_ECONOMICO  ← mesmo quando NEC = 0             (:2261)
```

- **Convenção de sinal:** com "estoque mínimo" marcado, `EST_REAL > 0` significa falta. Sem ele, o ramo da linha 2116 trata `EST_REAL < 0` como falta.
- **Exemplo com os padrões da tela** (giro e vendido marcados, dias = 0): estoque 10, nada vendido, giro 4.
  - `EST_REAL = −10`;
  - `NEC = 10` (linha 2116);
  - giro: `0 < 4`, então `NEC = 10 + 4 = 14`.
  - O resultado sugere **comprar 14 tendo 10 em estoque e consumo de 4 por mês**. Parece defeito; vale confirmar com um caso no desktop.
- **Ramo coerente:** só "mínimo + dias > 0" dá `mínimo − estoque + consumo × dias`.
- **Versão antiga** (`NecCompraOld.pas:690-699`): era simplesmente `NEC = ESTOQUE_MIN − ESTOQUE`.
- **Prazo do fornecedor:** `cad_forn.PRAZO_PREVISAO_ENTREGA_DIAS` e `REPOSICOES_MES` só são lidos quando há fornecedor filtrado (`LocalizaFornecedor`, `:484`). Servem só para as colunas informativas "Estoque de segurança = prazo × consumo diário", "Dias e Qtde margem seg." (`:2201-2210`). **Não entram na necessidade.**

### 1.5 Colunas da grade

Fonte: `.dfm`, `:1812-1853`, e `FormShow`, `:680-760`.

- **Identificação:** Marcar, Código, Cód. barras, Referência, Descrição, Marca.
- **Custos e compra:** Último custo, Custo médio, Última compra.
- **Unidades:** Un., Fracionável.
- **Resultado:** **Necessidade**, Unidade nec. (sigla de entrada).
- **Componentes:** Estoque, Produzindo, Montando, Comprado, Comp. mont., Vendido, Empenho.
- **Consumo:** 1º a 4º intervalo, Giro, Consumo diário.
- **Limites:** Est. mínimo, Estoque máximo.
- **Cadastro:** Indexado, Local do produto (local no setor).
- **Fornecedor:** Prazo forn., Qtde repos. por mês, Último fornecedor, Código no fornecedor (só com fornecedor filtrado).
- **Segurança:** Margem, Estoque de segurança, Dias e qtde de margem.
- **Controle:** Necessidade original (oculta; usada para anotar alterações na cotação).

As colunas do relatório ficam numa lista própria, e as do relatório padrão vêm pré-marcadas (`:670`).

### 1.6 Ações e o que gravam

| Ação | Grava | Linhas |
|---|---|---|
| Filtrar | `principal.nec_comp` (temporária por usuário: DELETE, INSERT e UPDATE linha a linha, DELETE no fim) | `:1144`, `:1234-1823`, `:2280` |
| Enviar à cotação | nada direto: preenche a tela `TCad_Cotacao` aberta; a quantidade alterada vira nota "QUANTIDADE ... ALTERADA DE x PARA y" | `:2560-2733` |
| Enviar ao pedido (modo pedido) | nada direto: `cdsEnvio`, depois `CadOrdemCompras` lança os itens | `:2486-2530`, `CadOrdemCompras.pas:5519` |
| Solicitação de compra | `principal.solic_compra` (`TSolicitacaoCompra.salvar`, observação fixa "SOLICITAÇÃO GERADA A PARTIR DA NECESSIDADE DE COMPRA"); `LOG` 5 quando o usuário recusa | `:2348-2475` |
| Atualizar estoque mínimo | `publico.cad_prod.ESTOQUE_MIN` + `LOG` 5 | `:2921-2967` |
| Imprimir | `principal.nec_comp_rel` (temporária), FastReport | `:2296`, `:3479` |
| Detalhes | só leitura | `uFrmDetalhesNecessidadeCompra.pas` |

**Detalhes** (`_Shared/uFrmDetalhesNecessidadeCompra.pas` e `.dfm`) mostra:
- consumo médio mensal e diário, estoque de segurança, montando, vendido, empenho e necessidade;
- "Data inicial de consumo", que na verdade é a **data de cadastro** do produto;
- um rótulo que mostra o **lote econômico**, apesar de o componente se chamar `LabelPontoDoPedido`;
- um gráfico com os 4 períodos;
- três abas:
  - **Previsão de compra:** `solic_compra` com `SITUACAO='W'` (`.dfm:687`);
  - **Histórico de compra:** notas de entrada com o **total da nota**, não a quantidade e o preço do item; o join com `transacoes` não usa a filial (`.dfm:742`);
  - **Pedidos em aberto:** `cad_comp.SITUACAO='EA'` (`.dfm:806`), enquanto o cálculo usa `AI/AP/FP`. Os dois números não batem.

**Alterar necessidade** (`_Shared/uFrmAlterarCampoNecessidadeCompra.pas`) é um modal com um único número.

### 1.7 Transferência Necessidade de Compra (060.02)

- **O que faz:** usa a mesma tela de filtros, com um **setor de origem** e um **setor de destino** (combos carregados em `:3533`) e caixas separadas para "considerar na origem" e "considerar no destino" (`.dfm:1748-1969`).
- **Cálculo** (`btnFiltrarClick`, `:741`):
  - roda a conta duas vezes, uma para a origem e outra para o destino;
  - casa as linhas do destino pela **posição** (`RecNo`, `:1866`), o que pressupõe a mesma ordem e a mesma quantidade de registros (frágil);
  - saldo da origem = estoque − produzindo − vendido − empenho [− montando] [+ comprado] [− giro] [− mínimo];
  - "a transferir" = menor valor entre a necessidade do destino e o saldo da origem (`:2141-2148`).
- **Transferir** (`btnTransferirClick`, `:2419`):
  - grava `AjustEstSetor` na saída e na entrada e chama `CAD.MovInterno('0', ...)`;
  - **não cria cabeçalho em `movinterno`**, não usa transação, e **os lotes e séries estão comentados** (`:2493-2520`);
  - não confere de novo o saldo.
- **Gerar pedido** (`SpeedButton1Click`, `:2334`):
  - cria um **pedido de venda** (`TCad_Orcamentos.createPedidoExterno`) para um cliente (a outra empresa), com a tabela de preço;
  - `uFrmDadosPedidoTransferenciaNecessidade.pas` pede o cliente e a tabela, **mas o código grava a tabela em `pedido.SetorEstoqueID`** (`uTransferenciaNecessidadeCompra.pas:2399`): é defeito.

### 1.8 Necessidade de Compra para Produção (sem permissão)

`_Shared/u_necessidadecompra.pas`, classe `TFRM_NecessidadeCompraProducao`.

- **Como funciona:**
  - o usuário informa produtos e quantidades a produzir (**números inteiros**) e um setor;
  - a rotina explode a estrutura `com_prod` de forma recursiva (`GradProdutos`, `:714`, e `MateriaPrima`, `:858`);
  - com "Descontar em estoque", compara com `TEstoqueReal.funEstoqueReal(produto, setor)`;
  - "Enviar" (`:976`) leva os itens para a cotação.
- **Defeitos:**
  - item repetido **multiplica** em vez de somar (`:790`);
  - `StrToFloat` com o ponto removido do texto, que estraga os decimais;
  - o join com `unid_prod` não filtra a unidade base e duplica linhas;
  - o envio busca fornecedores com `FP.PRODUTO IN (<códigos de fornecedor>)` (`:1070`);
  - um `break` dentro do `Locate` encerra o laço inteiro.
- **Proposta:** fica fora desta primeira entrega. O PPCP da web já tem estrutura, OP e empenho; a necessidade de materiais por OP ou plano de produção cabe melhor lá (ver decisão 19).

### 1.9 Parâmetros que as telas leem

| Parâmetro | Nível | Uso | No catálogo da API |
|---|---|---|---|
| `CONSID_COMPRAS` | empresa (`principal.empresas`) | marca "Comprado" ao abrir (`NecCompra.pas:638`) | **não**: incluir (engepad: N nas 2 filiais) |
| `DECIMAL_PROD_QTDE_COMPRAS` / `DECIMAL_PROD_UNIT_COMPRAS` | empresa | formato da quantidade e do custo (`:633-634`) | sim (`parametros_catalogo.js:231-232`, `:290-291`) |
| `SISTEMA` (L = livraria) | empresa | rótulo "Editora/Marca" (`:641`) | conferir; só rótulo |
| `FORNECEDOR_COLABORADOR` (L/B) | sistema (`principal.parametros`) | lista de fornecedores do colaborador no filtro (`:462-481`) | sim (`:38`) |
| `CORES` | sistema | visual da grade | não se aplica à web |
| `EXIBIR_NOME_FILIAL` | sistema | nome das empresas (transferência, `:612`) | sim (`:84`) |
| `FORMULA_ESTOQUE_REAL` | sistema | **não** é usada pela `NecCompra` (que tem fórmula própria); é usada pela necessidade para produção (`TEstoqueReal`) | sim (`:300`) |
| `setores.CONSIDERAR_NECESSIDADE_COMPRA` | cadastro do setor | só os setores marcados entram | já na tela Setores da web |

Engepad: `FORMULA_ESTOQUE_REAL = +funEstoqueGeral+funAcabEmMont-funProdVenda+funMvtoTransferenciaEnt-funMvtoTransferenciaSai-funSubEmMont-funSubEmPed`. O "comprado" (`funProdCompra`) não está na fórmula.

### 1.10 Defeitos e pontos confusos (o que "melhorar" e "simplificar")

1. **Sinais inconsistentes na fórmula:** sobra de estoque vira necessidade (exemplo em 1.4).
2. **Unidades misturadas:** o giro é dividido pelo fator de entrada, mas estoque, comprado e vendido ficam na base. No giro por pedidos, `PO.QUANTIDADE` entra sem o fator.
3. **O estoque máximo limita a compra**, quando deveria limitar o estoque.
4. **O lote econômico aplicado quando a necessidade é 0** cria compra sem necessidade.
5. **O mês corrente incompleto entra na média.**
6. **"Produzindo" é sempre 0 quando não se escolhe produto** (`:1361`).
7. **"Vendido" sem limite de data, setor ou empresa.** Na engepad, 719 dos 952 pedidos de venda `AI` têm mais de 1 ano e 413 dos 567 `FP` também.
8. **O filtro Empresa não restringe o estoque**: só a lista de transações.
9. **O prazo do fornecedor não entra na conta** e só aparece com fornecedor filtrado. Na engepad, todos os 2.986 fornecedores estão com prazo 0.
10. **O empenho parece invertido**: usa o consumido quando há consumo, em vez do que falta consumir.
11. **Desempenho:** inserts e updates linha a linha mais até 4 consultas por produto, com barra de progresso.
12. **Detalhes incoerentes:** pedidos `EA` × cálculo `AI/AP/FP`, "Ponto do pedido" = lote econômico, "Data inicial de consumo" = data de cadastro, histórico com o total da nota.
13. **Envio à cotação:** o `break` dentro do `Locate` (`:2589`) interrompe o envio do restante quando um produto já está na cotação.
14. **A transferência casa origem e destino pela posição, sem `movinterno`, sem transação e sem lotes; e o "pedido" grava a tabela de preço no lugar do setor.**
15. **Mais de 15 caixas e campos** cuja combinação muda o significado do número final, sem explicação na tela.
16. **`ESTOQUE_MINIMO` por setor** (`prod_setor`) é ignorado; só vale o mínimo do produto.

---

## 2. Revisão do banco (engepad, só leitura)

### 2.1 Tabelas usadas

| Tabela | Banco | Chaves e índices relevantes | Observações |
|---|---|---|---|
| `nec_comp` | principal | PK `CODIGO`; UNIQUE (`USUARIO`,`PRODUTO`); KEY `PRODUTO` | Temporária do desktop. **0 linhas.** A web não usa. |
| `nec_comp_rel` | principal | PK `CODIGO`; **sem índice em `USUARIO`** | Temporária do relatório. 0 linhas. A web não usa. |
| `prod_setor` | principal | UNIQUE (`SETOR`,`PRODUTO`,`LIG_COD_REFERENCIA`); KEY `PRODUTO` (duplicado em `IDX_PRODUTO`); FK `SETOR` → `setores` | 221.735 linhas; 12.445 produtos; 2.822 saldos negativos; **22 órfãs** (produto inexistente); `ESTOQUE_MINIMO` por setor em só 6 linhas |
| `setores` | principal | PK; KEY `EST_ATUAL`, `ATIVO` | 23 setores (22 ativos), todos da filial 1; 3 com `EST_ATUAL='X'`; **7 com `CONSIDERAR_NECESSIDADE_COMPRA='S'`** (padrão S; 0 nulos) |
| `cad_prod` | publico | PK; KEY `GRUPO`, `SUBGRUPO`, `MARCA`, `TIPO`, `ULT_FORNECEDOR`, `DESCRICAO` | 12.449 produtos, 7.224 ativos; `ESTOQUE_MIN > 0` em 478; `ESTOQUE_MAX > 0` em 3.896; `LOTE_ECONOMICO > 0` em 8; `ULT_FORNECEDOR = 0` em 4.611 (sem órfãos). **Não há campo de múltiplo de compra nem de ponto de pedido.** |
| `unid_prod` | publico | UNIQUE (`PRODUTO`,`ITEM`); KEY `PADR_ENT` | 12.749 unidades; 1 padrão de entrada por produto (sem duplicadas); **283 com fator de entrada > 1**; 2 produtos sem unidade base |
| `for_prod` | principal | PK; KEY `PRODUTO`, `FORNECEDOR`; FK `FORNECEDOR` → `cad_forn` | 13.418 linhas, 8.119 produtos, 2.112 fornecedores; **865 pares fornecedor+produto repetidos**; 1.331 com `ULT_CUSTO = 0`; sem órfãos |
| `cad_forn` | publico | — | `PRAZO_PREVISAO_ENTREGA_DIAS` e `REPOSICOES_MES` preenchidos em **0** dos 2.986 |
| `cad_comp` / `pro_comp` | principal | KEY `SITUACAO`, `SETOR`, `FORNECEDOR`; `pro_comp` KEY `PRODUTO`, UNIQUE (`ORDEM`,`SEQUENCIA`) | 507 itens a receber (`AI/AP/FP` + `APROVADO='A'`); `cad_comp`: 117 AI, 81 FP, 65 EA, 10.799 FI |
| `cad_orca` / `pro_orca` | principal | KEY `TIPO`, `SETOR`, `VENDEDOR`, `PEDIDO`(data); `pro_orca` KEY `PRODUTO`, `ORCAMENTO` | 7.790 dos 9.610 itens contam como "vendido em aberto"; pedidos antigos (item 1.10, 7) |
| `comp_orca`, `pro_lote`, `comp_lote`, `cad_lote` | principal | índices em `SUBPRODUTO`, `PRODUTO`, `LOTE` | **0 linhas** na engepad (sem montagem) |
| `producoes` | producao | KEY `PRODUTO`, (`SITUACAO`,`INICIO`) | 8 produções abertas |
| `ajuste_empenho` | producao | **sem chave primária**; KEY `PRODUCAO`, `PRODUTO` | 8.432 linhas, 55 de produções abertas |
| `mvto_produtos` | principal | KEY `PRODUTO`, `DATA_MVTO`, `TIPO`, `ENT_SAI`, `CANCELADA`, `CHAVE_MVTO`; **sem índice composto (`PRODUTO`,`DATA_MVTO`) e sem índice em `SETOR`** | 372.641 linhas (05/2021 a 10/2026), 158.035 nos últimos 12 meses; 7.978 com `SETOR = 0`. Últimos 12 meses: C-X 83 mil, B-S 37 mil, T 11 mil+11 mil, F-E 5,7 mil, F-X 4,6 mil, Q-S 3,5 mil, F-S 3,4 mil |
| `cad_nf` | principal | KEY `DATA_SAIDA_ENTRADA`, `TRANSACAO`, `FILIAL`, `VEND1` | — |
| `transacoes` | principal | UNIQUE (`FILIAL`,`CODIGO`) | — |
| `solic_compra` | principal | KEY `PRODUTO`, `SITUACAO`, `FILIAL` | 5.406 solicitações, 87 aguardando; só 1 gerada pela necessidade (observação) |

### 2.2 Conclusões da revisão

- **Não precisa de tabela nova** nem das temporárias: o cálculo fica em memória na API.
- **Desempenho:** o universo é de 7.224 produtos ativos. Os componentes são consultas agregadas por produto, que a API já faz em paralelo em `calcularPosicao`.
  - A consulta de consumo é uma só: `mvto_produtos` por `DATA_MVTO` no período (cerca de 40 mil linhas em 3 meses), com `GROUP BY PRODUTO, mês`. O índice `DATA_MVTO` atende.
  - Um índice (`DATA_MVTO`,`TIPO`) ou (`PRODUTO`,`DATA_MVTO`) só entra se o `EXPLAIN` da etapa 1 mostrar necessidade. Nesse caso vai um script em `api/scripts_banco/` com o impacto no desktop, que só ganha.
- **Órfãos encontrados** (22 em `prod_setor`) e **repetidos** (865 em `for_prod`):
  - não atrapalham o cálculo: o join é por produto e a lista de fornecedores usa `DISTINCT`;
  - a correção fica fora desta tela;
  - se o usuário quiser, um script à parte põe `NULL` no vínculo dos órfãos, como manda a regra.
- **Dados de apoio vazios na engepad** (prazo do fornecedor, lote econômico, quase nenhum mínimo): a tela precisa funcionar bem **só com o consumo** e ter valores iniciais na própria tela.

---

## 3. SAX Web hoje: o que reaproveitar

Ainda não existe tela, endpoint ou serviço de necessidade de compra, sugestão ou consumo médio. O único rastro é a flag `CONSIDERAR_NECESSIDADE_COMPRA` na tela de Setores (`api/models/compra/setor.js:73`; `saxweb3.0/app/Views/purchase/sectors/form.php:80`).

| Necessidade | Já existe | Onde |
|---|---|---|
| Disponível projetado por produto, em lote, pelos componentes da `FORMULA_ESTOQUE_REAL` (estoque, compra, venda, montagem, OS, orçamento, transferências, empenho, sublote/subpedido), respeitando as filiais e os setores do vendedor | `COMPONENTES`, `lerFormula()`, `lerFiltros()`, `calcularPosicao()`, exportados como `estoqueReal` | `api/controllers/compra/movimentacao_estoque.js:52-170`, `:194`, `:215`, `:266`, `:818` (já usados em `solicitacao_compra_acoes.js:286`) |
| Saldo na unidade base | `estoqueUnidades.sql.saldoBase` | `api/services/estoque/unidades.js` |
| Unidade de compra (padrão de entrada), fator, conferência de fração | `doProdutos`, `ordenar(...,'entrada')`, `quantidadeBase`, `conferirQuantidade` | `api/services/estoque/unidades.js:165`, `:136`, `:36`, `:111` |
| Consumo e giro | `saidasDosProdutos`, `giroDoProduto` (180 dias, ritmo), `comprasDosProdutos` | `api/controllers/compra/orcamento_compra.js:248`, `:288`, `:220` |
| Gerar orçamento de compra a partir de itens | `inclusao.preparar/gravar` (já usado pela cotação) | `orcamento_compra.js:1201`; `cotacao_compra_acoes.js:344`, `:437-458` |
| Criar cotação | `montarCotacao`, `gravarEstrutura`, `criar`; sugestão de fornecedores com o preço da última nota | `api/controllers/compra/cotacao_compra.js:727`, `:905`, `:989`, `:617`, `:556` |
| Criar solicitação de compra (343) | `criar` + `validarItem` | `api/controllers/compra/solicitacao_compra.js:417`; `services/compras/solicitacao_compra.js:39` |
| Transferência entre setores em aberto | `movinterno.gravar` (T), com lotes e `efetuar` pela rotina única | `api/services/estoque/movinterno.js:116`, `:162` |
| Fornecedores do produto | `GET /produto/:id/fornecedores` | `api/controllers/compra/produto_acoes.js:218` |
| Filtro avançado, colunas, filiais, auditoria, parâmetros | `utils/filtro_avancado.js`, `utils/colunas_grid.js`, `utils/filiais_usuario.js`, `utils/auditoria.js`, `utils/parametros_catalogo.js` (assuntos `compras` e `estoque`) | — |
| Catálogo modelo | `CAMPOS` e `COLUNAS` de produtos (com abaixo/acima do mínimo, estoque por setor) | `api/controllers/compra/produto_filtros.js` |
| Front | `painel_detalhe.js`, `acoes_registro.js`, `filtro_avancado.js`, `colunas_grid.js`, `exportacao.js`, `buscas/produto.js`, `buscas/fornecedor.js`; telas de Compras em `app/Controllers/Purchase/` (Purchase_quotes, Purchase_orders, Quotations, Purchase_requests, Stock_transfers, Sectors…) | `public/dist/js/helpers/` |
| Menu | grupo Compras e Estoque | `app/Views/templates/admin_sidebar.php:743-791` |
| Testes | Jest, serviço puro sem banco | `api/test/compra/*.test.js` (ex.: `cotacao_compra.test.js`) |
| Demo | `demo/gerar_dados.js` (`ETAPAS`) + `demo/dados/<tela>.js` | — |

Decisões já tomadas que afetam esta tela:
- **Solicitações (06/11):** "fora: Necessidade de compra". Agora ela entra, e o lote "Criar cotação" das solicitações continua igual.
- **Cotações (05/11):** preço sugerido pela última nota, preço só com `009.11`.
- **Unidades e lotes (07/11):** `mvto.QUANTIDADE` está na unidade base.
- **Transferências (10/11):** a web cria e efetua pela rotina única. Efetuar exige `053.06` + `053.11`; saldo insuficiente exige `053.07`.

---

## 4. Proposta: "o mais simples possível, melhorando"

### 4.1 A conta, uma só e explicada

Por produto, nos setores escolhidos, todos os números na **unidade de compra**: a padrão de entrada, com a base disponível como alternativa.

```
Consumo mensal      = saídas dos últimos N meses COMPLETOS ÷ N                     (padrão N = 3)
                      saídas = faturamento (saídas − devoluções) + produção (P/PU/PP/PSD/PST) + requisições (Q)
                      [+ acertos de saída, opcional]; só o que movimentou estoque
Consumo diário      = consumo mensal ÷ 30
Cobertura (dias)    = prazo de entrega do fornecedor (se houver) + dias para cobrir     (padrão 30)
Estoque alvo        = máximo(estoque mínimo, consumo diário × cobertura) × (1 + segurança%)
                      se houver estoque máximo: alvo = mínimo(alvo, estoque máximo)
Disponível projetado = estoque real pela FORMULA_ESTOQUE_REAL (estoque + a receber − reservado ...)
                      + "a receber de compras" sempre (se a fórmula não tiver funProdCompra, entra à parte e aparece separado)
Falta               = máximo(0, estoque alvo − disponível projetado)
Sugestão de compra  = falta arredondada para cima na unidade de compra (inteira se não fracionável),
                      no mínimo o lote econômico — só quando há falta
```

- **Uma convenção só:** positivo é o que falta. Não há caixas que mudem o sentido do número.
- **Opções da tela** (cada uma explica no próprio rótulo o que muda):
  - meses de consumo (1 a 12, padrão 3);
  - dias para cobrir;
  - segurança %;
  - "incluir acertos de saída";
  - "considerar pedidos de venda desde" (data; vazio = todos, como a fórmula do sistema).
- **Componentes** iguais aos da Movimentação de estoque (mesmos SQL, filiais e setores), o que dá o mesmo "estoque real" em todo o SAX Web.
- **Mínimo por setor:** com um único setor escolhido, vale o `prod_setor.ESTOQUE_MINIMO` quando for maior que 0; senão, o do produto.
- **Arredondamento:** feito na unidade padrão de entrada (ex.: falta de 37 UN numa caixa de 12 → 4 CX = 48 UN), com a conversão mostrada ("4 CX = 48 UN").
  - O cadastro não tem "múltiplo de compra". O fator da unidade de entrada faz esse papel. Campo novo fica fora (decisão 9).

### 4.2 Tela de listagem

Compras > **Necessidade de compra**, rota `purchase/purchase_needs`, no padrão de Fornecedores e Produtos.

- **Cabeçalho:** Ajuda (`saxweb-necessidade-de-compra`), menu Exportar (XLSX, CSV, PDF) e o seletor de ações em lote.
- **Filtros na tela:**
  - busca (código, descrição, referência);
  - setores (multi, só os liberados pela filial e com `CONSIDERAR_NECESSIDADE_COMPRA='S'`; padrão: os do "estoque atual");
  - fornecedor (busca compartilhada, modo "fornecedor do produto" ou "último fornecedor");
  - grupo, marca, tipo;
  - situação em segmentos: **Com falta** (padrão) / Abaixo do mínimo / Todos;
  - os parâmetros da conta (4.1) num painel "Como calcular" recolhido, com resumo em etiquetas.
- **Filtro avançado (obrigatório):**
  - campos do cadastro (grupo, subgrupo, marca, tipo, fornecedor do produto, último fornecedor, fracionável, controla lote, mínimo, máximo, lote econômico, local);
  - campos **calculados** (falta, sugestão, consumo mensal, cobertura em dias, estoque real, a receber, reservado). Os calculados são filtrados **depois** da conta, num caminho próprio do catálogo (`calculado: true`), sem SQL vindo da tela.
- **Colunas (obrigatório):**
  - **padrão:** Produto (descrição + código/referência), Un. compra, Estoque, A receber, Reservado, Disponível, Consumo/mês, Cobertura (dias), Mínimo, **Falta**, **Comprar** (editável), Último fornecedor, Último custo (`009.11`);
  - **opcionais:** máximo, lote econômico, consumo por mês (um por mês do período), estoque por setor, último preço da nota, data da última compra, solicitações/cotações em aberto, valor estimado (`009.11`).
- **Grid:**
  - caixa de seleção na 1ª coluna;
  - "Comprar" editável na própria linha, com o valor calculado esmaecido ao lado quando alterado e um botão "voltar ao sugerido";
  - os valores editados ficam no `sessionStorage` junto com os filtros;
  - linha com aviso (ícone) quando já existe solicitação aguardando, cotação aberta ou pedido a receber do produto.
- **Prévia (painel lateral):** é o "por que comprar". Mostra a conta da seção 4.1 com cada número **clicável**:
  - estoque por setor;
  - pedidos de compra a receber (número, fornecedor, previsão, saldo);
  - pedidos de venda e OS reservando (com idade);
  - transferências em aberto;
  - empenhos de OP;
  - consumo mês a mês (mini gráfico de barras + notas e OPs do mês);
  - fornecedores com o último preço e a data;
  - solicitações e cotações em aberto.
  - No rodapé: "Abrir produto", "Mais ações".
- **Mais ações** (linha e prévia):
  - consultar produto, movimentação de estoque filtrada, fornecedores do produto;
  - **ajustar estoque mínimo** com base no consumo (opcional, decisão 14).
- **Ações em lote** (sobre os selecionados com "Comprar" > 0, mostrando a quantidade):
  1. **Gerar solicitações de compra** (343):
     - uma por item, na filial do setor (ou escolhida);
     - avisa as que já existem aguardando e deixa escolher.
  2. **Criar cotação** (029):
     - itens + fornecedores sugeridos (`for_prod` + última nota), editáveis antes de gravar;
     - abre a cotação criada.
  3. **Gerar orçamentos de compra por fornecedor** (027):
     - agrupa pelo fornecedor escolhido em cada linha (padrão: o último fornecedor; sem fornecedor = pede um);
     - um orçamento em aberto (EA) por fornecedor, com o último preço quando houver `009.11`; segue a aprovação normal.
  4. **Transferir de outro setor** (053):
     - aparece quando outro setor liberado tem **sobra** (disponível acima do próprio alvo);
     - propõe a quantidade (o menor valor entre a falta e a sobra);
     - grava uma transferência **em aberto** pela rotina existente, a ser efetuada na tela de Transferências com as regras que já valem (lotes, 053.06/053.11/053.07).
- **Exportação:** XLSX/CSV com as colunas do usuário e PDF "Necessidade de compra" (agrupar por fornecedor, grupo ou marca), sempre com todos os registros dos filtros. Acima de 1.000 registros, vai em segundo plano.
- **Celular:** filtros em duas colunas, grid responsiva, ações em lote no rodapé.

### 4.3 O que fica de fora (complexidade × uso)

- **Pedido de venda "de transferência" entre empresas** (desktop 060.02): na engepad todos os setores são da filial 1. A transferência entre setores cobre o caso; entre empresas fica para um pedido futuro.
- **Necessidade para produção** (explosão de estrutura) — vai para o PPCP (decisão 19).
- **Relatório em texto, relatório HTML e tabelas temporárias.**
- **Giro por "pedidos de venda" e listas de transações escolhidas uma a uma.** Usamos as saídas reais. Fica só a opção "considerar pedidos de venda desde".
- **Lançar os itens dentro de um pedido de compra já aberto** (modo `CreatePedidoCompra`): pode vir depois como botão "Necessidade" na tela do pedido.
- **Sazonalidade, previsão estatística, prazo de entrega calculado pelo histórico, curva ABC:** a curva ABC pode virar coluna depois.

### 4.4 API

- **`services/compras/necessidade_compra.js` (puro, sem banco):**
  - `consumoMensal(meses)`
  - `alvo({minimo, maximo, consumoDia, cobertura, seguranca})`
  - `disponivel(componentes, formula)`
  - `sugerir({falta, unidadeCompra, fracionavel, loteEconomico})`
  - `explicar(...)`: devolve os passos com rótulo, valor e origem, para a prévia e o PDF.
- **`controllers/compra/necessidade_compra.js`:**
  - `GET /necessidade_compra`:
    - lê os filtros (setores por `lerFiltros`, filiais por `filiais.condicao`) e o universo de produtos com os filtros do cadastro e do avançado (SQL do catálogo);
    - roda `estoqueReal.calcularPosicao` (componentes em paralelo), **uma** consulta de consumo `GROUP BY PRODUTO, ANO_MES`, unidades (`unidades.doProdutos`) e o último fornecedor e preço;
    - calcula em memória, aplica os filtros calculados, ordena e pagina;
    - responde `somente_total=1` e aceita `colunas`/`avancado`.
    - Cache por usuário + filtros (60 s) para a paginação e a exportação não recalcularem.
  - `GET /necessidade_compra/:produto`: prévia com os componentes e as listas de origem (limite de 20 por lista + "ver todos").
  - `GET /necessidade_compra/filtros`: catálogo `CAMPOS`/`COLUNAS`, num módulo próprio `necessidade_compra_filtros.js`.
  - `POST /necessidade_compra/solicitacoes | cotacao | orcamentos | transferencia`:
    - cada um confere a permissão da tela de destino e chama o serviço que já existe (`solicitacao_compra.criar`, `cotacao_compra.criar`, `orcamento_compra.inclusao`, `movinterno.gravar`), numa transação;
    - a observação diz "Gerado pela Necessidade de compra em dd/mm/aaaa por X";
    - devolve os códigos criados;
    - a auditoria fica com a rotina de cada destino, que já registra.
- **Registros:** `TELAS` de `filtro_salvo.js` e `grid_preferencia.js` (`necessidade_compra`).
- **Desempenho esperado:** cerca de 12 consultas agregadas + 1 de consumo para 7 mil produtos, abaixo de 2 s na engepad. A meta (decisão 21) é medida na etapa 1 com `EXPLAIN`.

### 4.5 Permissões

Nenhum código novo, porque o desktop já tem o item **060**:

| Ação na web | Permissão | Observação |
|---|---|---|
| Abrir a tela, consultar, prévia, exportar | `060.01` "Acessar" | A exportação também usa `060.01`, como o desktop (não há função de relatório no 060) |
| Ver custos e preços | `009.11` | Colunas e prévia: sem a permissão, aparecem com cadeado |
| Gerar solicitações | `343.02` | |
| Criar cotação | `029.02` | |
| Gerar orçamentos de compra | `027.02` | `027.15` "Gerar Compras Automáticas" existe no desktop; ver decisão 12 |
| Transferir de outro setor | `060.02` + `053.02` | Efetuar continua na tela de Transferências (`053.06`/`053.11`) |
| Ajustar estoque mínimo (se entrar) | `009.03` Alterar produto | Com auditoria em `cad_prod` |

- **No front:** nada some. Botão sem permissão mostra o aviso com o caminho (`bloqueio_permissao`); grupo 060 em `permissoes_grupos()`.
- **Na API:** `helper.verificarPermissao` em cada POST.
- **Desktop:** não há permissão nova, então `PERMISSOES.xml` e TRV não mudam. Se a decisão 12 criar `060.03`, entram o XML (3ª linha do 060, na ordem) e o script.

### 4.6 Parâmetros (catálogo, por nível)

| Parâmetro | Nível | Assunto no catálogo | Ação |
|---|---|---|---|
| `CONSID_COMPRAS` | Empresa (Parâmetros da empresa > Regras das telas) | Compras / Necessidade de compra | **Incluir**: "Contar os pedidos de compra a receber na necessidade de compra (S/N)". No desktop só marca a caixa "Comprado"; na web passa a definir se o "a receber" entra quando a `FORMULA_ESTOQUE_REAL` não tem `funProdCompra` (decisão 6). |
| `DECIMAL_PROD_QTDE_COMPRAS` / `DECIMAL_PROD_UNIT_COMPRAS` | Empresa | Compras | Já existe; acrescentar "e na Necessidade de compra" na ajuda |
| `FORMULA_ESTOQUE_REAL` | Sistema | Estoque/Solicitações | Já existe; acrescentar "a Necessidade de compra do SAX Web usa esta fórmula para o disponível; a do desktop tem conta própria" |
| `FORNECEDOR_COLABORADOR` | Sistema | Cadastros/Fornecedores | Já existe; acrescentar o uso no filtro de fornecedor |
| `EXIBIR_NOME_FILIAL` | Sistema | Auxiliar | Já existe |
| `SISTEMA` (L) | Empresa | — | Só rótulo "Editora/Marca": entra com a explicação de que é só visual |
| `setores.CONSIDERAR_NECESSIDADE_COMPRA` | Cadastro do setor | (tela Setores) | Ajustar a ajuda: "entra na necessidade de compra do SAX desktop **e do SAX Web**" |
| Meses de consumo, dias para cobrir, segurança % | — | — | **Não viram parâmetro**: ficam na tela, com padrão salvo por usuário (`sessionStorage` + filtro salvo). Decisão 7 |

Depois, os posts das duas telas de parâmetros (3697/3727) são atualizados.

### 4.7 Filiais, auditoria, dados e wiki

- **Filiais:**
  - setores só das filiais liberadas (`lerFiltros` já faz);
  - componentes de venda e compra pelo `SETOR` do documento, como a fórmula;
  - o consumo pelo `mvto_produtos.SETOR` dos setores escolhidos;
  - a prévia não mostra documentos de empresa não liberada.
- **Auditoria:** a tela não grava nada próprio. As gravações em lote passam pelas rotinas de destino (com auditoria e log), com a origem na observação. "Ajustar estoque mínimo", se entrar, registra em `cad_prod` com `auditoria.registrar` (tabela já em `UserLog::CADASTROS`).
- **Demo:** `demo/dados/necessidade_compra.js` com:
  - 15 produtos fictícios: com consumo regular, com mínimo, com máximo, caixa de 12 (fator 12), não fracionável e com lote econômico;
  - notas e requisições de saída nos últimos 4 meses;
  - pedido de compra a receber;
  - pedido de venda reservando (um com mais de 1 ano);
  - um setor com sobra para a transferência;
  - uma solicitação aguardando, para o aviso.
- **Wiki:** post `saxweb-necessidade-de-compra` (categorias SAXWEB e Compra / Estoque), com:
  - "Onde fica";
  - a conta explicada com um exemplo;
  - filtros, colunas, prévia, ações em lote e exportar;
  - **Pontos de atenção:** pedidos antigos inflando o reservado, setores marcados para a necessidade, unidade de compra, prazo do fornecedor zerado, permissões;
  - No celular;
  - prints do demo.
  - Atualizar também os posts de Solicitações, Cotações, Orçamentos e Setores onde citam a necessidade.

### 4.8 Testes

- **Jest do serviço puro** (`test/compra/necessidade_compra.test.js`):
  - sobra não vira necessidade (o caso do 1.4);
  - unidades com fator;
  - fracionável × inteiro;
  - lote econômico só com falta;
  - máximo como teto do estoque;
  - meses completos;
  - mínimo por setor;
  - devolução subtraindo consumo.
- **Teste dourado (opcional):** 5 produtos da engepad, comparando componente a componente com a Movimentação de estoque (o mesmo `calcularPosicao`).
- **Navegador:** filtros, edição de "Comprar", 4 ações em lote no demo, as 3 larguras, exportação acima de 1.000 itens.

### 4.9 Etapas

| Etapa | Conteúdo | Esforço |
|---|---|---|
| 1 | API: serviço puro + testes, `GET` lista/prévia/catálogos, consulta de consumo, medição e `EXPLAIN` (índice só se precisar, com script) | 2 a 2,5 dias |
| 2 | Tela: listagem, filtros, "Como calcular", colunas, filtro avançado, prévia explicada, edição de "Comprar", exportação (XLSX/CSV/PDF), menu e permissões no front | 2 a 2,5 dias |
| 3 | Ações em lote: solicitações, cotação, orçamentos por fornecedor, transferência; avisos de duplicidade; (opcional) ajustar mínimo | 1,5 a 2 dias |
| 4 | Parâmetros no catálogo e ajudas, demo, wiki (e posts relacionados), artefato da equipe, conferência no navegador | 1 a 1,5 dia |

Fora destas etapas: necessidade para produção no PPCP, botão "Necessidade" dentro do pedido de compra e da cotação, e o app.

---

## 5. Decisões para o usuário

| # | Ponto | Recomendação |
|---|---|---|
| 1 | Onde fica | Compras > **Necessidade de compra** (`purchase/purchase_needs`), depois de Solicitações, como no desktop |
| 2 | A conta | A fórmula única da seção 4.1 (alvo − disponível = falta), substituindo as 8 caixas do desktop |
| 3 | Disponível | Usar a **`FORMULA_ESTOQUE_REAL`** (o mesmo estoque real da Movimentação de estoque e das transferências), mostrando cada parte |
| 4 | Consumo | Saídas reais (faturamento − devoluções + produção + requisições), **meses completos** (padrão 3), acertos opcionais; sem giro por pedidos e sem escolher transações |
| 5 | Pedidos de venda antigos | Opção "considerar pedidos de venda desde" (vazio = todos) + idade na prévia; não mudar a fórmula do sistema |
| 6 | A receber de compras | Entra sempre que a fórmula não o tiver; o `CONSID_COMPRAS` (empresa) entra no catálogo para ligar ou desligar |
| 7 | Meses, dias para cobrir, segurança | Campos da tela com padrão (3 meses, 30 dias, 0%), salvos por usuário; sem parâmetro novo |
| 8 | Unidade | Mostrar e sugerir na **unidade padrão de entrada** (com conversão visível); opção de ver na base |
| 9 | Múltiplo de compra | Usar o fator da unidade de entrada; **sem** campo novo no produto nesta entrega |
| 10 | Estoque máximo e lote econômico | Máximo = teto do **estoque alvo**; lote econômico = mínimo da compra **só quando há falta** (corrige o desktop) |
| 11 | Mínimo por setor | Com um setor só, usar `prod_setor.ESTOQUE_MINIMO` quando > 0; senão, o do produto |
| 12 | Permissões | Reusar **060.01/060.02** e as permissões dos destinos (343.02, 029.02, 027.02, 053.02); sem código novo. (Alternativa: usar a `027.15` "Gerar Compras Automáticas" para gerar orçamentos) |
| 13 | Ações em lote | As 4: solicitações, cotação, orçamentos por fornecedor, transferência em aberto |
| 14 | "Atualizar estoque mínimo" do desktop | Trazer como "Ajustar mínimo pelo consumo" em Mais ações, com `009.03` e auditoria; ou deixar para depois |
| 15 | Quantidade editada | "Comprar" editável na grid, guardada na sessão; sem tabela de "lista de compra" salva |
| 16 | Duplicidade | Avisar (não bloquear) quando houver solicitação aguardando, cotação aberta ou pedido a receber, e deixar o usuário escolher |
| 17 | Fornecedor do orçamento | Padrão = último fornecedor; trocar por linha (busca compartilhada) antes de gerar; sem fornecedor = pede |
| 18 | Transferência | Só entre setores liberados, propondo min(falta, sobra), gravada **em aberto**; efetuar na tela de Transferências |
| 19 | Necessidade para produção | Fora; levar ao PPCP (materiais de OP/plano), com proposta própria |
| 20 | Pedido de venda entre empresas | Fora (sem uso na engepad) |
| 21 | Desempenho | Cálculo em memória com consultas agregadas e cache de 60 s; meta de menos de 3 s para 7 mil produtos; índice só se o `EXPLAIN` pedir, com script |
| 22 | Banco | Sem tabela nova; não usar `nec_comp`/`nec_comp_rel`; órfãos e repetidos fora desta entrega (script à parte se o usuário quiser) |

### Perguntas

1. **Consumo:** além de faturamento, produção e requisições, devo contar outro tipo de saída (ex.: "Corretor de estoque" C, que tem 83 mil movimentos na engepad, quase todos sem movimentar estoque)?
2. **Prazo do fornecedor:** está zerado em todos os fornecedores da engepad. Usar só "dias para cobrir" ou também estimar o prazo pelo histórico (pedido → nota de entrada) numa etapa futura?
3. **Pedidos de venda antigos** (719 AI com mais de 1 ano): devem ser revistos no cadastro (tarefa à parte) ou basta a opção "desde"?
4. **Orçamento de compra gerado:** usar o último preço da nota (com 009.11) ou deixar o unitário zerado para o comprador negociar?
5. **"Ajustar mínimo pelo consumo"** (decisão 14): entra agora ou depois?
6. **Botão "Necessidade" dentro do pedido de compra e da cotação** (como no desktop): na próxima etapa ou não precisa?

---

## 6. Respostas do usuário (12/11/2026)

As 22 decisões da seção 5 seguem como recomendado, com os ajustes abaixo.

| Pergunta | Resposta | Efeito na proposta |
|---|---|---|
| 1. Outras saídas no consumo | Considerar as requisições | Consumo = faturamento − devoluções + produção + **requisições (Q)**; o "Corretor de estoque" (C) e os demais tipos não entram. Acertos de saída continuam opcionais. |
| 2. Prazo do fornecedor | Levar em conta o prazo pelo histórico | Entra **nesta entrega**: prazo estimado = mediana dos dias entre a data do pedido de compra e a entrada da nota que o recebeu, nos últimos 12 meses, do fornecedor usado na linha (último fornecedor ou o escolhido). Sem histórico, vale o `PRAZO_PREVISAO_ENTREGA_DIAS` do cadastro; sem os dois, 0. A prévia mostra o prazo, a origem (histórico com N pedidos, cadastro ou sem prazo) e os pedidos usados. Cobertura = prazo + dias para cobrir. |
| 3. Pedidos de venda antigos | Considerar todos os pedidos em aberto; o cliente baixa o que não usa mais | **Sem** a opção "considerar pedidos de venda desde" (decisão 5 muda): o reservado usa todos os pedidos em aberto, como a fórmula do sistema. A prévia mostra a idade de cada pedido e o post da wiki orienta a baixar os que não vão ser entregues (Ponto de atenção). |
| 4. Preço no orçamento gerado | Com valor zerado | Orçamentos de compra gerados com unitário 0, para o comprador negociar. O último preço continua só como informação na grid e na prévia (com 009.11). |
| 5. Ajustar mínimo pelo consumo | Depois | Fora desta entrega (decisão 14 adiada). |
| 6. Botão "Necessidade" no pedido e na cotação | Não precisa | Fora. |
