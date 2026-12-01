# Ajuste de empenho do PPCP no SAX Web — levantamento e proposta

Data: 19/11/2026. **Este documento só levanta e propõe.** Nada foi alterado em código, banco ou desktop.

Pedido: levantamento para criar no SAX Web a tela "Ajustes de empenho" do PPCP (desktop `TForm_AjustesEmpenho`). Não é a
tela de Vendas "Ajuste de empenho sobre pedido" (`AjusteEmpenhoPedido`, tabelas `ajuste_empenho_pedido`/`prod_ajuste_empenho`).

Fontes:
- Desktop: `../newsax/Forms And Units/PCP/AjustesEmpenho.pas` (2.103 linhas) e `.dfm` (1.589 linhas), latin1. O ramo
  local era `tarefa/separacao-trava`; os dois arquivos são idênticos aos do `develop` (conferido com `git diff develop`).
  As linhas citadas são as do arquivo original.
- Banco: engepad no MySQL local (Docker `mysql56`), só `SELECT`/`SHOW`. Nenhum dado de cliente foi copiado (só contagens e códigos).
- API, SAX Web e aplicativo: estado atual dos repositórios.

---

## 0. Resumo

- **O que a tela faz no desktop:** a partir do código da ordem de produção, mostra os componentes do empenho
  (`ajuste_empenho`) e deixa informar, por componente, o **setor** de onde sai, a quantidade **utilizada** e a **perdida**;
  permite incluir/trocar/excluir componente; numa segunda aba registra **perdas com motivo** (`apon_perda`: componente de
  origem, produto destino da perda, motivo, quantidade, lote); para componentes com lote/série abre a escolha dos lotes
  separados (`lotes_series_empenho`, TIPO 1 utilizado / 2 perdido).
- **Ela não movimenta estoque nem custo.** Só grava o empenho. Quem baixa é o **encerramento da OP**
  (`u_dm_ordem_producao.MovimentarEstoqueMateriaPrima`: saída PU de `utilizado + perdido` no `SETOR` do empenho) e o custo
  do acabado sai de `SUM(CUSTO × (QUANTIDADE + PERDIDO)) / quantidade da OP`.
- **No desktop o encerramento obriga a passar por ela**: `btnEncerrarClick` abre o ajuste em modal e só encerra se ele for
  salvo (`ModalResult = mrOK`).
- **No SAX Web isso já existe dentro do "Encerrar ordem"** (Mais ações da OP): a janela traz utilizado/perdido/setor e
  lotes, grava `ajuste_empenho` e encerra numa transação. **O que falta na web** é ajustar o empenho **sem encerrar**
  (durante a produção), incluir/trocar/excluir componente com OP em andamento, a aba de perdas com produto destino e
  a consulta/alteração dos lotes do empenho.
- **Permissão:** o desktop não confere nenhuma permissão própria (menu sem `Cad.Permissao`; a tela só pede 009.01 ao abrir a
  busca de produto). Proposta: código novo **1038 – Ajuste de empenho** (livre no registro).
- **Banco:** `ajuste_empenho` sem chave primária, com repetidos e 1.504 linhas de OP que não existe; `lotes_series_empenho`
  sem índice por OP; `apon_perda` com **significado trocado** entre o desktop e o apontamento da web.

---

## 1. Desktop

### 1.1 Como a tela é aberta

| Onde | Arquivo / linha | Observação |
|---|---|---|
| Menu PPCP > Produções > "Ajuste de empenho" | `u_menuppcp.pas` 322–326 (`MenuConsultaAjustedeEmpenhoClick` → `AbrirNovaAba`), `u_menuppcp.dfm` 316–321 | Sem conferência de permissão |
| Item "Novo cadastro de ajustes de empenho" | `u_menuppcp.pas` 307–320, `.dfm` 322–327 | `Visible = False` |
| Encerrar ordem (consulta de OPs) | `PCP/u_consultaOrdemProducao.pas` 388–490 (`btnEncerrarClick`) e 495–510 (`AbrirAjusteEmpenhoProducao`) | Exige 424.06; abre o ajuste em modal com a OP preenchida (`Tag = 10`); só encerra se o ajuste for salvo |
| `uMenuSax.pas` 1597–1603 | trecho comentado | — |
| Outras unidades que citam `AjustesEmpenho` | `PCP/InsereLoteSeriePCP.pas` 73, `_Shared/SelectLoteSerie.pas` 139, `_Shared/u_selectloteserie.pas` 162 | Só no `uses` (constantes); não abrem a tela |

Permissão: `Resources/Permissoes/PPCP-TREEVIEW.TRV` (CP850) tem 400, 424, 427–431, 1007–1010, 1037 (Cadastro) e 703, 1028
(Producao); **não há item de ajuste de empenho**. `PERMISSOES.xml` não tem nenhuma `<Chave>` com "empenho"; a 424 tem 11
funções (01 Consultar, 02 Inserir, 03 Alterar, 04 Relatórios, 05 Separar Estoque, 06 Encerrar Produção, 07 Estornar
Produção, 08 Encerramento parcial, 09 Estornar parcial, 10 Reimprimir relatórios, 11 Excluir). Na base engepad,
`permissoes_funcoes` tem 424 (11) e 1037 (5); 1038 não existe.

### 1.2 Campos e grids (`AjustesEmpenho.dfm`)

- **Cabeçalho**: `edtCodProducao` (Produção, com busca), `Label4` (início e lote da OP), `Label8` (produto acabado).
- **Aba "Composição"** — `Grid` (15 colunas; `.dfm` 310–325; constantes `.pas` 166–183):
  Item, Código, Descrição, Un. (unidade de fator 1), Quantidade (prevista), **Setor** (botão de busca), **Utilizado**,
  **Perdido**, (coluna vazia: o antigo "Substituto"), Estoque (estoque real + quantidade prevista), ocultas: Controla
  lote/série, Cód. de barras, Referência, Outro código. Editáveis: Setor, Utilizado, Perdido (`GridCanEditCell` 790–794).
  Linha fica vermelha quando utilizado + perdido > estoque (`GridGetCellColor` 1816–1828).
  Menu de contexto (`PopupMenu3`, `.dfm` 1575–1588): "Atualizar a coluna Utilizado com a Quantidade" (linha) e "...em
  todos os itens" (1204–1237; não vale para itens com lote/série).
- **Painel de inclusão** (`Panel7`): Item, Produto (busca), Quantidade, Custo médio, Total (quantidade × custo), Lote,
  Setor. Enter inclui/altera a linha na grid; quantidade 0 num item existente pergunta e exclui (1383–1581).
- **Aba "Motivos de Perda"** — `GridPerda` (`.dfm` 1151–1162): Item, Código (componente de origem), Produto origem,
  Qtde, Lote, Motivo, Desc. motivo, Cód. produto destino, Produto destino, Endereço destino (`Local_produto`).
  Campos: componente de origem (escolhido na composição da OP, `Composicao.pas`), motivo (`MotivosPerda`), produto
  destino (busca de produtos), quantidade, lote, "Qtde. prod. origem" (vai para a coluna Perdido do componente).
  Delete apaga a perda na hora (681–711); menu "Remover..." (`PopupMenu2`) apaga **todas** as perdas do mesmo componente (1916–1949).
- **Botões**: "Salvar" (`sbValidarSalvar`, valida e chama o oculto "Salvar lotes/series" `SpeedButton3`, `ModalResult = 1`), "Cancelar".

### 1.3 Leitura (`LocalizaProducao`, 258–496)

- `producoes` (LOTE, INICIO, SITUACAO) da OP.
- `ajuste_empenho` com `ITEM > 0`, unidade de fator 1, `cad_prod.CONTR_LOTE_SERIE`; para produto com lote, Utilizado e
  Perdido vêm da soma de `lotes_series_empenho.QTDE_UTILIZADO` (TIPO 1 e 2, por `LIG_ID_PRODUCAO` e `ITEM`) (330–351).
- Coluna Estoque: `TEstoqueReal.funEstoqueReal(produto, 0, usuário) + QUANTIDADE` (394).
- `apon_perda` + `cad_prod` + `motivo_perda` da OP (415–453).
- OP com `SITUACAO <> 'A'`: inclusão e edição desligadas (457–474).

### 1.4 Gravação (`sbValidarSalvarClick` 1976–2039 → `SpeedButton3Click` 831–1070)

Validações:
1. Setor zerado com utilizado diferente de zero → bloqueia (1982–1989).
2. `LOTE_OBRIGATORIO = 'S'` → linha com lote em branco bloqueia (1991–2001).
3. `INFORMA_UTILIZADO_AJUSTE_EMPENH = 'S'` → todas as linhas com utilizado > 0; senão, pelo menos uma linha com quantidade e utilizado > 0 (2004–2034).

Gravação (sem transação, SQL concatenado):
- `apon_perda`: `UPDATE` por (PRODUCAO, ITEM) ou `INSERT (ITEM, PRODUCAO, PRODUTO_ORIGINAL, PRODUTO_PERDA, QTDE, LOTE, MOTIVO)` (872–955).
- Linhas novas selecionadas na grid: `INSERT ajuste_empenho (producao, produto, perdido)` (957–1015).
- Toda linha: `UPDATE ajuste_empenho SET SETOR, PERDIDO, UTILIZADO, QUANTIDADE WHERE PRODUCAO AND PRODUTO` e
  `ULTIMO_VALOR = utilizado − SUM(mvto_produtos.QUANTIDADE TIPO 'PU' da OP e do produto)` (1019–1057).
- `Cad.Log('5', 'AJUSTES DE EMPENHO DA PRODUÇÃO - Cód.: n')` (1059).
- Exclusão de componente (fora do Salvar, na hora): `DELETE ajuste_empenho` e `lotes_series_prod_prod` (1318–1343, 1418–1436).
- Lotes do componente: `u_SelectLoteSerieApontamento.pas` 260–310 apaga e regrava `lotes_series_empenho` (ITEM, LIG_ID_PRODUCAO,
  SEQUENCIA, LOTE_SERIE, QTDE_SEPARADA, QTDE_UTILIZADO, QTDE_DIFERENCA, TIPO) a partir dos lotes **separados** para a OP
  (`lotes_series_orca` com `LIG_ID_PRODUCAO`, "Separar estoque" 424.05).

**Não grava** estoque (`prod_setor`, `mvto_produtos`, `lote_serie_setor`), custo, situação da OP nem `CUSTO` do componente.

### 1.5 Quem usa o que ela grava (encerramento, `PCP/u_dm_ordem_producao.pas`)

- `MovimentarEstoqueProdutoAcabado` 569–: custo unitário do acabado = `SUM(CUSTO × (QUANTIDADE + PERDIDO)) / producoes.QUANTIDADE` (632–640) — usa o **previsto**, não o utilizado.
- `MovimentarEstoqueMateriaPrima` 872–1050: para cada `ajuste_empenho` com `utilizado > 0`, `INSERT mvto_produtos` TIPO
  'PU', saída de `(UTILIZADO + PERDIDO) × fator`, no `SETOR` do empenho, e `UPDATE prod_setor`; depois baixa
  `lote_serie_setor` pelos `lotes_series_empenho` (sem filtrar setor).

### 1.6 Parâmetros lidos

| Parâmetro | Nível | Onde | Efeito |
|---|---|---|---|
| `COD_PROD_PRODUCAO` | sistema | 549, 609, 934, 1519, 1626, 1848, 1904, 2052 | Por qual código o produto é buscado/mostrado (código, fabricante, original, referência) |
| `INDICE` | sistema | 941, 1526, 1855, 1910, 2059 | Custo médio × índice para produto indexado (só exibição/total do painel) |
| `LOTE_OBRIGATORIO` | sistema | 1991 | Lote obrigatório no ajuste (ver defeito 5) |
| `INFORMA_UTILIZADO_AJUSTE_EMPENH` | sistema | 2004 | Utilizado obrigatório em todas as linhas |
| `CORES` | sistema | 1146 | Visual da grid (só desktop) |
| `DECIMAL_PROD_QTDE` | empresa | 1157 | Casas decimais da quantidade |
| `SISTEMA` | empresa | 1159 | Rótulos das colunas ocultas (só desktop) |

No encerramento (não nesta tela): `PRODUCAO_SEM_OPERACAO`, `CALC_CUSTO_MEDIO_ORDEM_PRODUC`, `ENCERRA_OPERACAO_NA_PRODUCAO`.
Os já catalogados estão em `../api/utils/parametros_catalogo.js` 201–208 (`PPCP_SISTEMA`). Valores na engepad:
`LOTE_OBRIGATORIO = S`, `INFORMA_UTILIZADO_AJUSTE_EMPENH = N`, `COD_PROD_PRODUCAO = 0`, `CONTR_LOTE_SERIE = L`.

### 1.7 Relatórios

Não existe relatório nem impressão nesta tela. (A consulta de OPs tem os relatórios da 424.04.)

### 1.8 Defeitos do desktop (não copiar)

1. Sem transação; exclusão de componente e de perda grava na hora, antes do Salvar (1318–1343, 694–703).
2. `UPDATE ... WHERE PRODUCAO AND PRODUTO`, sem `ITEM` (1034–1056): produto repetido na OP recebe os mesmos valores (baixa em dobro); trocar o produto de um item não grava (o `WHERE` usa o código novo).
3. Componente novo só é inserido se a linha estiver **selecionada** (`rowselect`, 959) e entra com `ITEM = 0`, `CUSTO = 0`, `SETOR = 0` (1004–1011); como a leitura filtra `ITEM > 0` (351), o item some da tela e o custo do acabado fica menor.
4. O `PERDIDO` das linhas selecionadas recebe a soma de **todas** as perdas da aba (979, 1010) — depois sobrescrito pelo valor da grid.
5. "Lote obrigatório" olha a coluna errada: `LOTE_ITEM = 2` vem de `u_selectloteserie.pas` 146 (é a coluna Código) e o laço começa na linha 0 (cabeçalho) — na prática **nunca barra**.
6. "Setor zerado" compara texto (`= '0'` × `'0,000'`): barra linhas com setor 0 mesmo sem utilizado.
7. `InserirSeries` (833–859) e `InserirBotao` (260–298) nunca são chamados; a tabela `lotes_series_prod_prod` não existe na base.
8. Custo médio lido para a perda e não usado (925–943).
9. Exclusão pelo campo Quantidade nunca executa (condição contraditória, 1307–1314).
10. "Remover..." apaga todas as perdas do mesmo componente; Delete apaga por produto + destino + motivo (pode levar várias linhas).
11. `UPDATE apon_perda ... LOTE =" lote "` grava o lote com espaços (902).
12. O `ITEM` gravado em `lotes_series_empenho` é o número da linha da grid, não `ajuste_empenho.ITEM` (778).
13. OP encerrada: os campos ficam bloqueados, mas o Salvar continua disponível (a confirmar se grava).
14. Encerramento: custo do acabado ignora o utilizado (usa o previsto + perdido) — 1.5.

---

## 2. SAX Web, API e aplicativo hoje

| O que | Onde | Situação |
|---|---|---|
| Model `ajuste_empenho` (PK falsa em PRODUCAO, sem UTILIZADO/PERDIDO/ULTIMO_VALOR) | `../api/models/ppcp/ajuste_empenho.js` | Incompleto; usado por `operacoes.js` |
| Controller `ajuste_empenho.js` (`criarAjusteEmpenho`) | `../api/controllers/ppcp/ajuste_empenho.js` | 19 linhas, sem rota |
| Criação/alteração da OP grava o empenho (ITEM 1..n, QUANTIDADE, CUSTO, SETOR) | `../api/services/ppcp/ordem_producao.js` 697–704, 757–761 | Sem trava, a **alteração apaga e recria** `ajuste_empenho` (perderia utilizado/perdido/setor ajustados). Travas atuais: apontamento, movimento, estoque separado (503–506) |
| Encerramento com ajuste de empenho | `../api/controllers/ppcp/ordens_producao_encerramento.js` (`prever` 171, `ajusteValidado` 216, `encerrar` 251; rotas `GET /ordens_producao/:id/encerramento` e `POST /:id/encerrar`, 424.06) | Grava SETOR/UTILIZADO/PERDIDO/ULTIMO_VALOR **por ITEM**, valida como o desktop, baixa pela rotina única (`services/estoque/movimento.js`), lotes informados > `lotes_series_empenho` > FIFO, desconta perdas já baixadas no apontamento, auditoria em `producoes` |
| Perda no apontamento | `../api/services/ppcp/apontamento.js` 517–563 (`registrarPerda`) | Baixa o componente **na hora** (PU, COMPLEMENTO "Perda no apontamento"), soma ao `PERDIDO` e grava `apon_perda` com **PRODUTO_ORIGINAL = produto da OP e PRODUTO_PERDA = componente** (o desktop usa PRODUTO_ORIGINAL = componente e PRODUTO_PERDA = produto destino) |
| Consulta de componentes | `../api/controllers/ppcp/ordens_producao_consulta.js` 182–203 (`GET /ordens_producao/:id/componentes`) | Previsto, utilizado, perdido, substituto, setor, lote |
| Substituir componente (painel de operações) | `../api/controllers/ppcp/operacoes.js` 825–990, rota `POST /operacoes/substituir-produto` (424.03); front `../saxweb3.0/public/dist/js/ppcp/operations_panel/utils/engenharia.js` | Sem transação nem auditoria; grava `SETOR = 1` e `ITEM = 1` fixos e atualiza por produto sem ITEM |
| Reserva no estoque real / necessidade de compra | `../api/services/compras/setor.js` 389–410, `../api/controllers/compra/necessidade_compra.js` 528–531 | OP aberta reserva `utilizado + perdido` (ou o previsto quando os dois são 0) **no SETOR do empenho** — ajustar o empenho muda a reserva |
| Tela da OP | `../saxweb3.0/public/dist/js/ppcp/production_orders/utils/acoes.js` (Mais ações: "Componentes e empenho" 81–95, "Encerrar ordem" 186–320) | Modal de encerramento com o ajuste; não há ajuste sem encerrar |
| Menu PPCP | `../saxweb3.0/app/Views/templates/admin_sidebar.php` 1832–1940 | Painel, Ordens, Operações/Apontamentos, Apontamento direto, Etiquetas, Previsão; sem ajuste de empenho |
| Aplicativo | `../saxweb-aplicativo/lib/screens/ppcp/apontamento/apontamento_screen.dart` | Aponta perda (mesmo serviço); sem ajuste de empenho |
| Lotes compartilhados | `../saxweb3.0/public/dist/js/helpers/buscas/lote_serie.js` (`distribuirLotes`, `informarLotesPendentes`), `../api/services/estoque/lotes_consultas.js` (`saldosNoSetor`, `sugerirFifo`) | Reaproveitáveis |

**Reaproveitar:** `ajusteValidado` e `lotesDoComponente` do encerramento (passar para um serviço `services/ppcp/ajuste_empenho.js`
usado pelo encerramento e pela tela nova), `setoresDoUsuario`, `visibilidade_producao`, `permissao_ppcp`, busca de produto,
busca de setor, `distribuirLotes`, `auditoria.registrar`, histórico (`includes/historico_alteracoes`).

---

## 3. Revisão do banco (engepad, só leitura)

### 3.1 `engepad_producao.ajuste_empenho` (8.432 linhas, 1.271 OPs; cópia `bkp_ajuste_empenho_20261031` com 8.424)

Estrutura: PRODUCAO, PRODUTO, ITEM `int NOT NULL DEFAULT 0`; CUSTO, QUANTIDADE, UTILIZADO, PERDIDO, DEVOLVIDO, SUBST,
QTDE_PROD `decimal(16,7) NOT NULL DEFAULT 0`; PROD_SUBST int; LOTE_PRODUTO `varchar(11) DEFAULT '0'`; SETOR `int NOT NULL
DEFAULT 0`; ULTIMO_VALOR `decimal(10,2) NULL`. Índices só `IDX_AJUSTE_PRODUCAO (PRODUCAO)` e `IDX_AJUSTE_PRODUTO (PRODUTO)`.
Sem gatilhos.

| Item | Situação | Proposta |
|---|---|---|
| Chave primária | **Não tem**; a API usa (PRODUCAO, PRODUTO, ITEM) | Não criar agora (repetidos abaixo e o desktop grava ITEM 0); a API sempre grava por (PRODUCAO, ITEM, PRODUTO) |
| Índice para a tela | `IDX_AJUSTE_PRODUCAO` basta (média de 7 componentes por OP) | — |
| Repetidos (PRODUCAO, PRODUTO, ITEM) | 12 grupos / 24 linhas, todos na OP 26 (encerrada) | Remover as duplicadas idênticas (opcional, com backup) |
| Mesmo produto em dois itens | 2 casos (OP 393; e OP 0) | Manter (pode ser legítimo) |
| Mesmo ITEM com produtos diferentes | 26 grupos em 8 OPs (192, 302, 328, 347, 414, 891, mais OPs 0 e 1261 inexistentes) | Manter; a tela mostra e grava por (ITEM, PRODUTO) |
| `PRODUCAO` órfã (OP não existe) | 1.504 linhas de 194 OPs (6 com PRODUCAO = 0); 38 com utilizado > 0 | Não mexer (o vínculo é a própria chave; ficam invisíveis). Registrar |
| `PRODUTO` | 3 zerados, 2 órfãos | A tela mostra "produto não cadastrado" e não deixa utilizar |
| `SETOR` | 8.355 preenchidos, 77 zerados, 0 órfãos, 0 inativos; 0 zerados com utilizado > 0 | Validar setor ativo na API (422) |
| `ITEM` | 2 zerados | — |
| `PROD_SUBST`, `SUBST`, `DEVOLVIDO`, `QTDE_PROD` | todos 0 | Colunas sem uso (o desktop comentou "substituído/devolvido"). Não usar |
| `LOTE_PRODUTO` | 8.432 com '0', nenhum preenchido | Não usar como lote do componente (o lote vai em `lotes_series_empenho`) |
| `UTILIZADO` / `PERDIDO` | 2.153 com utilizado > 0; **0** com perdido > 0; 8 com utilizado > previsto; 11 com 0 < utilizado < previsto; 0 negativos | — |
| `ULTIMO_VALOR` | 6.271 nulos, 2.146 ≠ 0, sempre igual ao utilizado | Manter a regra do desktop |
| `CUSTO` | 344 com custo 0 | No componente novo gravar o custo médio atual |
| Situação das OPs | 8 abertas, 1.069 encerradas; 778 encerradas sem nenhum utilizado (encerradas sem ajuste — origem antiga) | — |
| Componentes com lote/série | 0 (nenhum componente controla lote na engepad) | Testar lote no demo |
| Front × API | Encerramento: front envia `{item, produto, utilizado, perdido, setor}`, API lê os mesmos nomes | Tela nova usa o mesmo formato |

### 3.2 `engepad_producao.apon_perda` (0 linhas na engepad; 16 no demo)

PK (PRODUCAO, ITEM); índices MOTIVO e OPERACAO_PRODUCAO_ID; colunas novas da web (OPERACAO_PRODUCAO_ID, MVTO_ID, SETOR,
USUARIO_ID, DATA_HORA). Sem vínculos para medir na engepad. **Conflito de significado** (ver 2): desktop
PRODUTO_ORIGINAL = componente, PRODUTO_PERDA = produto destino; web PRODUTO_ORIGINAL = produto da OP, PRODUTO_PERDA = componente.
Leitores na web: `operacoes_apontamento.js` 392 (junta pelo PRODUTO_PERDA), `analise_ppcp.js` 103 (só motivo e quantidade).

### 3.3 `engepad_principal.lotes_series_empenho` (0 linhas na engepad e no demo)

PK `CODIGO`; `LIG_ID_PRODUCAO int NULL`, `ITEM varchar(3)` (número formatado '001'), `TIPO smallint` (1 utilizado, 2 perdido),
`LOTE_SERIE int NOT NULL DEFAULT 0`. **Sem índice por OP** (lido pelo encerramento e pela tela). Sem chave estrangeira (correto: desktop).
Proposta: índice `IDX_LSE_PRODUCAO (LIG_ID_PRODUCAO, ITEM, TIPO)`.

### 3.4 Outras

- `lotes_series_orca` com `LIG_ID_PRODUCAO > 0`: 0 linhas (separação da OP não é usada na engepad); índice `LIG_ID_PRODUCAO` existe.
- `motivo_perda`: 2 motivos, ambos ativos.
- `mvto_produtos` TIPO 'PU': 3.650 linhas de 526 OPs, 0 de perda no apontamento, 1.537 com SETOR 0 (legado do desktop), 0 órfãs. Índice `INDEX_MVTOPRODUTOS (CHAVE_MVTO, ITEM, TIPO, ENT_SAI, ...)` atende o `ULTIMO_VALOR`.
- `producoes`: PK CODIGO; índices em SITUACAO+INICIO, FILIAL, PRODUTO, COD_PRODUCAO, usuário — atendem a busca de OP.
- `lotes_series_prod_prod`: **não existe** (código morto do desktop).

---

## 4. Permissão

- Desktop: nenhuma. Encerrar exige 424.06; a tela isolada abre sem permissão.
- Registro (`../saxweb-ia/registro/permissoes.md`): próximo livre **1038**; na base, 1038 não existe.
- Proposta: **1038 – Ajuste de empenho** (PPCP, grupo "Producao" do `PPCP-TREEVIEW.TRV`, ao lado da 424 no banco):
  01 Consultar, 02 Gravar o ajuste (utilizado, perdido, setor e lotes), 03 Incluir, trocar ou excluir componente,
  04 Registrar perdas (motivo e produto destino), 05 Relatórios. Entra em `PERMISSOES.xml` e no TRV (skill `permissao-nova`)
  e em `permissoes_grupos()` do `Permission_helper.php`.

---

## 5. Decisões propostas (para o usuário)

1. **Onde fica e formato da tela.** Desktop: menu PPCP > Produções > "Ajuste de empenho", tela de operação por OP.
   Proposta: tela de operação (não listagem de cadastro) em `ppcp/production_orders/:id/empenho`, aberta por
   (a) menu PPCP > "Ajuste de empenho" (abre a busca de OP, só abertas por padrão), (b) Mais ações da OP, (c) botão
   "Ajustar empenho" dentro da janela Encerrar. **Recomendado: a+b+c**, sem listagem própria (a listagem de OPs já tem
   filtros, colunas e exportação; exigir listagem padrão aqui duplicaria).
2. **Layout.** Cabeçalho com a OP (produto, quantidade, situação, início/lote); card "Componentes" em grid responsiva
   (previsto, setor, utilizado, perdido, já baixado como perda, estoque disponível no setor, lotes); card recolhível
   "Perdas e subprodutos"; Histórico; barra de ações Cancelar/Salvar. Ações "Utilizado = previsto" na linha e em todos.
   **Recomendado.**
3. **Estoque ao gravar.** Desktop: não movimenta (só no encerramento). (a) Igual ao desktop — só grava o empenho;
   (b) baixar na hora. **Recomendado: a**; mostrar o aviso quando utilizado + perdido > disponível no setor (como a linha
   vermelha), sem bloquear (quem bloqueia é a rotina única no encerramento).
4. **Perdas já baixadas no apontamento.** O apontamento já baixa a perda e soma ao `PERDIDO`. Proposta: o perdido não
   pode ficar menor que o já baixado (422) e a tela mostra "já baixado no apontamento". **Recomendado.**
5. **OP encerrada.** Desktop bloqueia a edição. Proposta: somente leitura, com aviso "estorne o encerramento para
   ajustar". **Recomendado.**
6. **Incluir, trocar e excluir componente** com a OP aberta. Desktop permite (com defeitos 2, 3, 9). Proposta: permitir
   com 1038.03, por (ITEM, PRODUTO), ITEM novo = máximo + 1, custo = custo médio atual (× índice se indexado), setor
   obrigatório; excluir só se o componente não tiver baixa (perda apontada/lote reservado) → 409. Trocar o produto
   substitui a rotina do painel de operações (decisão 13). **Recomendado.**
7. **Alteração da OP depois do ajuste.** Hoje `ordem_producao.alterar` apaga e recria o empenho. (a) Ajuste gravado
   (utilizado ou perdido > 0) vira trava de componentes na edição; (b) a recriação preserva setor/utilizado/perdido por
   produto. **Recomendado: a** (mais simples e previsível).
8. **Lotes/séries dos componentes.** Desktop: só escolhe entre os lotes **separados** (424.05, desktop) e grava em
   `lotes_series_empenho`. Proposta: escolher pelo `distribuirLotes` entre os lotes com saldo no setor do componente
   (FIFO sugerido), gravar em `lotes_series_empenho` (TIPO 1 utilizado, 2 perdido, ITEM = `ajuste_empenho.ITEM` em 3
   dígitos, QTDE_SEPARADA = separado ou 0) e o encerramento já os usa (origem "empenho"). **Recomendado.**
9. **Parâmetro "Lote obrigatório".** No desktop a verificação nunca barra (defeito 5) e na web vale só para itens sem
   lote/série com `LOTE_PRODUTO` vazio (todos têm '0'). (a) Na web: componente que controla lote, com utilizado ou
   perdido, precisa ter os lotes informados para gravar o ajuste; (b) manter como está. **Recomendado: a**, e atualizar a
   explicação no catálogo (inclusive "no desktop a verificação não age").
10. **Parâmetro "Quantidade utilizada obrigatória"** (`INFORMA_UTILIZADO_AJUSTE_EMPENH`). Proposta: na tela de ajuste vale
    só como aviso (o ajuste pode ser gravado parcialmente durante a produção) e continua obrigatório no encerramento.
    (a) aviso no ajuste e bloqueio no encerramento; (b) bloqueio nos dois, como o desktop. **Recomendado: a.**
11. **Custo do produto acabado.** Desktop e web usam `CUSTO × (previsto + perdido)`. (a) manter; (b) usar
    `CUSTO × (utilizado + perdido)` quando houver utilizado. **Recomendado: b** (correção; muda o custo dos próximos
    encerramentos — avisar o desktop, que continua com a fórmula antiga). Pode ficar para outra etapa.
12. **Perdas e subprodutos (`apon_perda`).** Desktop: componente de origem, produto destino, motivo, quantidade, lote; sem
    entrada do produto destino no estoque. (a) Igual ao desktop, só registro; (b) dar entrada do produto destino
    (sucata/retalho) no estoque no encerramento. **Recomendado: a agora, b em etapa futura.**
13. **Significado de `apon_perda` (web × desktop).** Proposta: alinhar ao desktop — PRODUTO_ORIGINAL = componente,
    PRODUTO_PERDA = produto destino (no apontamento, sem destino, o próprio componente) — corrigindo
    `services/ppcp/apontamento.registrarPerda` e `operacoes_apontamento.js`; script que acerta as linhas gravadas pela web
    (as que têm `OPERACAO_PRODUCAO_ID`/`MVTO_ID`). **Recomendado.**
14. **Substituir componente do painel de operações** (`POST /operacoes/substituir-produto`): sem transação/auditoria,
    `SETOR = 1` fixo. Proposta: passar a usar o mesmo serviço do ajuste (decisão 6). **Recomendado.**
15. **Permissões.** (a) Código novo 1038 com 01–05 (seção 4); (b) reaproveitar 424.03 (alterar OP). **Recomendado: a.**
    Sem permissão nada some (bloqueio_permissao + `sem_permissao()`); API confere em toda gravação (`permissao_ppcp`).
    Encerrar continua 424.06 e passa a gravar o ajuste com ela (como hoje).
16. **Visibilidade.** OP de empresa não liberada → 404 (`visibilidade.liberada`, sem a 400.12 só as OPs do usuário);
    setor escolhido precisa ser do usuário (`setores_vendedor`), como o encerramento. **Recomendado.**
17. **Auditoria e histórico.** `auditoria.registrar` com tabela `ajuste_empenho`, entidade "Ajuste de empenho", registro =
    OP, campo a campo por componente ("Item 2 – utilizado", "setor"...), perdas incluídas/excluídas; resumo no log do
    desktop como "AJUSTES DE EMPENHO DA PRODUÇÃO"; histórico na tela (065.01); incluir em `UserLog::CADASTROS`. **Recomendado.**
18. **Relatório.** Desktop não tem. (a) PDF "Ajuste de empenho da OP" (previsto × utilizado × perdido × diferença, custo,
    perdas) com 1038.05; (b) sem relatório. **Recomendado: a**, simples, no modelo `relatorio_pdf.php`.
19. **Celular.** Tela responsiva a partir de 390px (componentes viram cartões). Aplicativo fica fora. **Recomendado.**
20. **Script de banco.** `script_ppcp_ajuste_empenho.sql`: índice em `lotes_series_empenho (LIG_ID_PRODUCAO, ITEM, TIPO)`;
    permissão 1038; (opcional) remover as 12 linhas duplicadas idênticas da OP 26; (dec. 13) acerto de `apon_perda` da web.
    Sem chave primária nem chave estrangeira em `ajuste_empenho`; órfãs não são excluídas. **Recomendado.**
21. **Wiki.** Post "SAX Web: ajuste de empenho" (slug `saxweb-ajuste-de-empenho`) e revisão do post das Ordens de
    produção (Encerrar). **Recomendado.**

Perguntas em aberto:
- A tela deve abrir também OPs encerradas para consulta (dec. 5) ou só abertas?
- Há cliente que usa a separação de estoque da OP (424.05, `lotes_series_orca`)? Se sim, a escolha de lotes (dec. 8)
  deve se limitar aos separados, como o desktop.
- Confirmar no desktop compilado se o Salvar grava com a OP encerrada (defeito 13).

---

## 6. Etapas propostas

1. **API (serviço + rotas):** `services/ppcp/ajuste_empenho.js` (ler, validar, gravar por ITEM em transação, lotes em
   `lotes_series_empenho`, perdas, auditoria), extraindo `ajusteValidado`/`lotesDoComponente` do encerramento, que passa a
   usá-lo; rotas `GET/PUT /ordens_producao/:id/empenho`, `POST/DELETE .../empenho/componentes`, `.../empenho/perdas`,
   com `permissao_ppcp` (1038) e visibilidade; trava de componentes na alteração da OP (dec. 7); testes em `api/test/ppcp/`.
   Script de banco + permissão 1038 (XML/TRV do desktop).
2. **Front:** controller/rota `Ppcp\ProductionOrders::empenho` (ou controller próprio), view no padrão de formulário,
   JS `public/dist/js/ppcp/production_orders/empenho/`, item de menu, Mais ações e botão no Encerrar; histórico;
   celular; teste em `tests/telas`.
3. **Correções relacionadas:** `apon_perda` (dec. 13), substituir componente (dec. 14), custo do acabado (dec. 11, se aprovado),
   catálogo de parâmetros (dec. 9 e 10).
4. **Relatório PDF** (dec. 18), dados no demo (`gerar_dados.js`: OP aberta com componente com lote, perda apontada,
   componente em uso), post da wiki, artefato de refatoração.

Pendências futuras: entrada do produto destino da perda no estoque (dec. 12 b); ajuste de empenho no aplicativo.
