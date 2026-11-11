# Etiquetas no SAX Web — análise e proposta (pedido e faturamento)

Data: 11/11/2026 · Situação: **levantamento, sem nenhuma alteração** de código, banco ou desktop.

Pedido do usuário: criar no SAX Web um **configurador de etiquetas** em que o cliente escolha o modelo (tamanho/folha),
as **variáveis** disponíveis (começando por **pedido** e **faturamento**) e, na geração, ver um **PDF na tela** para
conferir e mandar para a impressora.

Resposta curta: **sim, é possível**, e a base para isso já existe em parte (geração de PDF de etiquetas da OP, código de
barras Code128, fila de impressão térmica com agente local). A recomendação é um **editor visual em milímetros** (arrastar
e soltar sobre a área da etiqueta), modelos guardados como **JSON em tabela nova**, variáveis vindas de um **catálogo na
API** (com permissões e filiais), e **PDF gerado na API** (pdfkit + bwip-js) aberto no navegador para conferência e
impressão; impressão direta em térmica (ZPL) fica para a fase 2, reaproveitando a fila e o agente que o PPCP já usa.

---

## 1. Como o desktop faz hoje

### 1.1 Telas e onde são abertas

| Tela (arquivo) | O que faz | Onde abre / permissão |
|---|---|---|
| `_Shared/TiposEtiquetas.pas` | Consulta das configurações (filtro por tipo com checkboxes) | Menu Configurações: `085.01` (`uMenuSax.pas:4851`, `u_menuconfiguracao.pas:343`); excluir `085.04` (`TiposEtiquetas.pas:274`), alterar `085.03` (`:312`) |
| `_Shared/CadTipoEtiqueta.pas/.dfm` | O "configurador": cadastro de uma configuração | a partir da consulta acima |
| `_Shared/u_ImpressaoEtiqueta.pas` | Diálogo genérico "escolha a configuração + impressora" (usado por Entradas/Apontamentos de operações) | `u_ImpressaoEtiqueta.pas:76-92` |
| `VENDAS/EtiqPedidos.pas` | **Etiquetas – Pedidos**: digita o pedido, escolhe setor (local do produto), configuração e impressora; grade dos itens com marcar, **cópias** e **volumes** editáveis | `322.01` (`uMenuSax.pas:3321`, `u_menuconfiguracao.pas:646`) |
| `VENDAS/EtiquetaOrc.pas` | Etiqueta a partir do **pedido/orçamento aberto** (tipo PEDIDO), da **O.S.** ou das **caixas da separação** (tipo CAIXA) | `017.27` em Pedidos (`ORCAMENTOS.pas:7458`); `017.28` na separação com leitor (`SeparPedidoComLeitor.pas:1702`, `uSeparPedidoComLeitorFaturamento.pas:1388`) |
| `VENDAS/EtiqFatur.pas` | **Etiquetas – Faturamentos**: consulta de notas com filtros (empresa, emissão, transação, série, cidade, vendedor, transportadora, expedição, vencimento, "etiqueta/DANFE impressa") e impressão em lote; também DANFE simplificada (FastReport) e etiquetas de marketplace/Correios (Plug4Market, Precode, ViPP, Loggi) | `112.01` (`uMenuSax.pas:2399`); também aberta pela Expedição (`Expedicoes.pas:834`) |
| `VENDAS/EtiquetaFatur.pas` | Etiqueta do **faturamento aberto** na consulta de notas | `033.11` (`ConsNF.pas:5929-5939`, que já preenche as cópias com os volumes da nota) |

Demais telas de etiqueta (só para inventário — fases futuras):

| Arquivo | Tipo (`tipos_etiq.TIPO`) | Observação |
|---|---|---|
| `VENDAS/EtiqProdutos.pas` (5.882 linhas) | PRODUTO | a maior; também tem relatórios FastReport (`etiquetaProdutoModelo1..3.fr3`) e ACBrETQ |
| `VENDAS/EtiqGrades.pas` | GRADE | permissão de Produtos 018 (`uMenuSax.pas:4822`) |
| `VENDAS/EtiqSeriesLotes.pas` | SERIE_LOTE | `349.01` |
| `VENDAS/EtiqVeiculos.pas` + `RelEtiqVeiculos.pas` | VEICULO | `318.01` |
| `_Shared/EtiqClientes.pas` | CLIENTE | `086.01`; também FastReport (`etiquetaClienteMalaDireta1.fr3`) |
| `FINANCEIRO/EtiqReceb.pas` / `EtiquetaReceb.pas` | RECEBIMENTO | `151.01` e `102.21` |
| `_Shared/uImpressaoEtiquetasEntradasApontamentos.pas` | ENTRADA / APONTAMENTO | PCP Operações `400.08` |
| `PCP/uImpressaoEtiquetaOrdemProducao.pas`, `uImpressaoEtiquetaLoteProducao.pas` | PRODUTO / LOTE | `703` (já existe no SAX Web: `ProductionOrders::etiquetas`) |
| `GESTAOVENDAS/u_EtiquetasClientesCatalogos.pas` | CLIENTE | Gestão de vendas `480.06` |
| `ARMAZEM/forms_consulta/uFrmEtiquetasArmazem.pas` | ARMAZEM | só com WMS (`ZCAD_PARAATIVAR_RECURSOS_WMS`, `TiposEtiquetas.pas:139`); `586.05` |
| `VENDAS/QREtiqRhema.pas` | — | QuickReport fixo de um cliente (Rhema), sem configuração |

### 1.2 O que o cliente configura (`CadTipoEtiqueta`)

A configuração é **um texto livre (memo)** em que o usuário digita a etiqueta "desenhada" com caracteres e insere
**marcadores** de variáveis escolhidos numa lista (duplo clique cola o marcador — `CadTipoEtiqueta.pas:354-367`). Não há
área gráfica nem medidas em milímetro.

- **Marcador**: `»A01[30]` = variável `A01` ocupando **30 caracteres** (alinhamento à esquerda ou direita fixo por
  variável). A substituição é feita por `TCAD.EncSubst` (`_Shared/DADOS.pas:19847`), que lê o tamanho entre colchetes e
  completa com espaços — ou seja, o layout é uma **grade de caracteres monoespaçados**.
- **Formato** (`cmbFormato`, `.dfm:849-853`), gravado em `FORMATO`:
  - **C – Canvas**: impressão gráfica pela impressora do Windows, fonte Courier New no tamanho `TAM_FONTE`, margens em
    **linhas/colunas** (`MARG_SUP`, `MARG_ESQ`), orientação; código de barras pelo marcador
    `»»BAR[largura,altura,tipo,"dado"]` (`.dfm:867`) com 22 simbologias (2 de 5, 39, 128A/B/C, 93, EAN8, EAN13, UPC…,
    `.dfm:612-634`) e posição do texto do código (`POS_TEXT`, `.dfm:652-658`). Desenho em `uPedidoUtils.pas:1112-1142`.
  - **H – HTML**: grava `ETIQUETA.HTML` na pasta do programa e abre no navegador (`uPedidoUtils.pas:1106-1109`, `:1639`).
  - **M – Matricial**: texto puro com códigos da impressora (condensado, 1/6 ou 1/8 de polegada — `CONDENSADO`,
    `SEXTO_OITAVO`; tabela `impressoras` com `COND1..3`, `SEXTO1..3`, `OITAVO1..3`, `PULAR1..3`).
  - **T – Térmica**: o memo contém os **comandos crus da impressora** (PPLA/Argox na prática — veja a ajuda da imagem
    `2Y0100001500075FERRO`, `CadTipoEtiqueta.pas:1130-1146`), com os marcadores no meio; o resultado é gravado direto na
    porta/compartilhamento da impressora (`AssignFile(Arquivo, AImpressora.Local)`, `uPedidoUtils.pas:1100-1103`). O campo
    **Modelo** (`MODELO`) guarda o modelo do ACBrETQ (`etqPpla, etqPplb, etqZPLII, etqEpl2, etqEscLabel, etqTSPL` —
    `uConfiguracaoEtiqueta.pas:130-136`), usado para limpar memória/imagem (`EtiqFatur.pas:755-770`). Em Térmica o
    "Núm. de colunas" vira "N.º de prod." (etiquetas lado a lado no rolo) — `CadTipoEtiqueta.pas:1186-1195`.
- **Número de colunas** (`NUM_COL`): quantas etiquetas lado a lado; no pedido térmico só existem variáveis para **2
  colunas** (`»A00..A35` para a 1ª e `»A36..A72` para a 2ª — `CadTipoEtiqueta.pas:1375-1491`; `uPedidoUtils.pas:1216`).
- **Imagem** (`FOTO`, `NOME_ARQUIVO` até 16 caracteres): bitmap monocromático para térmica (`IMPRESSAO_IMAGEM`).
- **Impressora padrão** (`IMPRESSORA_PADRAO` → `principal.impressoras`), **"Obrigatório informar usuário ao imprimir"**
  (só produtos).
- **Visualizar** troca os marcadores por dados de exemplo (`CadTipoEtiqueta.pas:369-946`) — é a única pré-visualização.
- Gravação: SQL montado por concatenação; aspas e barra invertida trocadas por `¤` e `¥` no texto (`:293`); bloqueia
  duplicidade só quando descrição + tipo + formato + posição do texto + colunas são iguais (`:255-274`). Sem log de
  alteração.

### 1.3 Variáveis existentes

**Pedido** (`CamposPedido`, `CadTipoEtiqueta.pas:1375-1532`; preenchimento em `uPedidoUtils.pas:1219-1300`; dados de
`EtiqPedidos.pas:630-685` e `EtiquetaOrc.pas:366-528`):

| Grupo | Variáveis (código desktop → origem) |
|---|---|
| Cliente | A00 código, A01 nome/razão, A02 apelido, A03 endereço, A04 cidade-UF, A05 CPF/CNPJ, A29 CEP, A30 fone comercial, A31 fone residencial, A32 celular — `publico.cad_clie`; **usa o endereço de entrega quando o CEP de entrega está preenchido** (`EtiqPedidos.pas:634-638`) |
| Pedido | A21 número, A23/A26 vendedor (`cad_vend`), A24 código externo, A25 identificação interna, T01 tipo do pedido (`tipos_pedidos`), V03 previsão de entrega, V05 "volume qtde transportada" (`cad_orca.QUANTIDADE`) |
| Item / produto | A06 código, A07 código de barras (nº fabricante), A08 referência/nº original, A09 quantidade do pedido, A10 descrição, A33-A35 descrição em partes, A11 descrição reduzida, A12 grupo, A13 marca, A14 custo médio, A15 último custo, A16 preço de venda (`prod_tabprecos` da tabela do item), A17 local do produto no **setor escolhido** (`prod_setor`), A18-A20 características 1-3 e A22 quantidade da característica (`carac_orca`), A27/A28 ordem de compra e item, A73 complemento, A75 nome do contato do item (`cli_cont`), T03 quantidade separada |
| Volumes | V01 volumes do cadastro do produto (`cad_prod.VOLUMES`), V07 total de volumes (contador "n/total") |
| Empresa | E0 razão social, E1 fantasia, E2 CNPJ (`principal.empresas` da filial do pedido) |
| Outros | G1 data atual, G2 data por extenso |

Obs.: custo médio e último custo saem na etiqueta sem nenhuma permissão de custo (no web isso precisa da permissão de
custos, ex. `009.11`).

**Faturamento** (`CamposFaturamentos`, `CadTipoEtiqueta.pas:1534-1618`; preenchimento em `EtiqFatur.pas:1817-…` e
`EtiquetaFatur.pas:900-975`; consulta em `EtiqFatur.pas:1730-1772`):

| Grupo | Variáveis |
|---|---|
| Nota | A0 série-número, A1 peso bruto, A2 peso líquido, **A3 volume "n/total"** (`cad_nf.QUANTIDADE`), A4 espécie, A5 valor total, A6 emissão, A7 nº do pedido, A8 identificação interna, A9 chave NF-e, F3 série, F4 número |
| Transporte | B0 transportadora (`cad_forn`), B1 placa, B2 UF do veículo, B3 marca, B4 número (dos volumes), B5 modalidade do frete, B6 sigla da cidade |
| Destinatário | C0 código, C1 nome, C2 apelido, C3 CPF/CNPJ, C4 RG/IE, C5 endereço, C6 bairro, C7 CEP, C8 cidade, D0 UF, P0 país, C9 telefone — cliente **ou fornecedor** conforme `cad_nf.CLI_FOR` |
| Entrega | D1 nome, D2 endereço, D3 bairro, D4 CEP, D5 cidade, D6 UF, D7 país |
| Empresa | E0 a E9 (razão, fantasia, CNPJ, IE, endereço, bairro, CEP, cidade-UF, telefone, e-mail) |
| Adicionais | F0-F2: três textos **digitados na hora da impressão** (`EtiquetaFatur.pas:958-960`) |
| Produto | G0 código, G1 descrição, G2 identificação 1 (nº original), G3 identificação 2 (outro código), G4 volume, G5 total de volumes, G6-G9 descrição em partes (`mvto_produtos`) |
| Compra | H0 pedido(s) de compra automático(s) ligados ao pedido de venda |
| Outros | Z9 número de cópias |

### 1.4 Regras de quantidade

- **Pedido** (`uPedidoUtils.pas:1156-1199`): uma etiqueta **por item marcado** × **cópias** do item (coluna editável,
  `EtiqPedidos.pas:503`); se o modelo usa `»V01/»V02`, multiplica pelos **volumes do produto** (`cad_prod.VOLUMES`;
  volume fracionado = volumes × quantidade, mínimo 1); com `»V07` numera "n/total" sobre a soma dos volumes marcados.
- **Faturamento** (`EtiqFatur.pas:519-522`, `:1774-1811`): cópias = **volumes da nota** (`cad_nf.QUANTIDADE`, mínimo 1),
  com opção "só 1 cópia"; `»A3` imprime "n/total". Se o modelo usa variáveis de produto (`G0..G9`) repete o conjunto
  **para cada produto** da nota.
- **Caixas da separação** (`EtiquetaOrc.pas:540-560`): uma etiqueta por caixa ainda não faturada (`caixa_separacao`).
- Não existe "posição inicial na folha" (pular etiquetas já usadas): a folha sempre começa da 1ª etiqueta.

### 1.5 Impressão externa (servidor de impressão do desktop)

Quando a impressora está marcada como **externa** (`impressoras.IMPRESSORA_EXTERNA = 'S'`), o desktop não imprime: grava
um JSON da lista de etiquetas em `principal.impressao_externa` (`EtiquetaOrc.pas:285-297`,
`uImpressaoExterna.pas:157-166`) e o **ServiceImpressao** (serviço Windows em `newsax/ServiceImpressao/uPrincipal.pas:357`,
`:534-552`) lê a fila e imprime com a mesma rotina. É a solução atual para imprimir "de longe" — mas só entende o formato
antigo (memo + marcadores).

### 1.6 Parâmetros lidos

| Parâmetro | Nível | Uso |
|---|---|---|
| `ZCAD_PARAATIVAR_RECURSOS_WMS` | sistema | mostra o tipo Armazém (`TiposEtiquetas.pas:139`) |
| `ZCAD_EMPRDECIMAL_PROD_QTDE(_VENDAS)`, `ZCAD_EMPRDECIMAL_PROD_UNIT(_VENDAS)` | empresa | casas decimais de quantidade e preço (`EtiqPedidos.pas:437-441`, `:662-669`) |
| `ZCAD_PARACORES` | sistema | só cores da grade (sem efeito no web) |

Nenhum parâmetro próprio de etiqueta (modelo padrão, impressora padrão etc.) — isso fica na própria configuração.

### 1.7 Limitações do formato atual (por que é "antiquado")

1. Layout em **grade de caracteres** (Courier, linhas/colunas), não em milímetros; não há fonte, negrito, tamanho por
   campo, alinhamento livre, rotação nem imagem fora da térmica.
2. **Sem pré-visualização real**: o "Visualizar" mostra texto com dados fictícios.
3. **Térmica = comandos crus** (PPLA/ZPL digitados à mão) — exige técnico; um modelo não serve para outra marca.
4. Variáveis duplicadas por coluna (A00…A35 / A36…A72) e limite de 2 colunas no pedido térmico.
5. Remove acentos (`Acentos()`), substitui aspas por `¤`, grava `CONFIGURACAO` em `blob` latin1.
6. Depende da impressora instalada no Windows/porta local; sem auditoria; sem filial.

---

## 2. Banco de dados (revisão)

Fonte: MySQL local (Docker `mysql56`), base **engepad**, só `SELECT`. As tabelas também existem em `demo_*`.

### 2.1 `publico.tipos_etiq` (configurações do desktop)

```sql
CREATE TABLE `tipos_etiq` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `CONFIGURACAO` blob NOT NULL,
  `NUM_COL` int(10) NOT NULL DEFAULT '1',
  `CONDENSADO` char(1) NOT NULL DEFAULT 'N',
  `SEXTO_OITAVO` char(1) NOT NULL DEFAULT 'S',
  `ORIENTACAO` enum('R','P') NOT NULL DEFAULT 'R',
  `TAM_FONTE` bigint(10) NOT NULL DEFAULT '0',
  `TIPO` enum('CLIENTE','FATURAMENTO','GRADE','ORDEM_SERVICO','PRODUTO','RECEBIMENTO','SERIE_LOTE','VEICULO',
              'PEDIDO','ENTRADA','APONTAMENTO','CAIXA','LOTE','LOTE_ENVIO','ARMAZEM') NOT NULL DEFAULT 'CLIENTE',
  `FORMATO` char(1) NOT NULL DEFAULT 'M',            -- C canvas, H html, M matricial, T térmica
  `MARG_SUP` int(10) NOT NULL DEFAULT '0',            -- em linhas
  `MARG_ESQ` int(10) NOT NULL DEFAULT '0',            -- em colunas
  `POS_TEXT` int(1) NOT NULL DEFAULT '0',
  `IMPRESSORA_PADRAO` int(10) NOT NULL DEFAULT '0',   -- principal.impressoras (0 = nenhuma)
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `NOME_ARQUIVO` varchar(16) DEFAULT NULL,
  `FOTO` longblob,
  `USUARIO_OBRIGATORIO_PRODUTO` enum('S','N') DEFAULT 'N',
  `MODELO` varchar(50) DEFAULT NULL,                  -- modelo ACBrETQ
  `IMPRESSAO_IMAGEM` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`CODIGO`), KEY `DESCRICAO`, KEY `TIPO`, KEY `FORMATO`, KEY `IMPRESSORA_PADRAO`
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED;
```

- Fica no banco **público** (`uConfiguracaoEtiqueta.pas:66`): vale para todas as filiais; não tem `FILIAL`, usuário nem datas.
- Chave primária ok; sem chave estrangeira (correto — o desktop grava `0` em `IMPRESSORA_PADRAO`); índices nas colunas de
  filtro. Unicidade só por regra do programa (descrição + tipo + formato + posição + colunas).
- **Quantidade na base engepad: 0 configurações** (também 0 em `demo_publico`). Não foi possível medir quantos modelos
  e de que formato os clientes usam — ver pergunta P1 (medir só contagens nas bases dos clientes).
- Órfãos: não medíveis (tabela vazia). A consulta pronta para medir em cliente:
  `IMPRESSORA_PADRAO > 0 AND IMPRESSORA_PADRAO NOT IN (SELECT CODIGO FROM principal.impressoras)`.

### 2.2 Tabelas ligadas

| Tabela | Uso | engepad |
|---|---|---|
| `principal.impressoras` | impressora padrão/local (porta), códigos de controle matricial, `IMPRESSORA_EXTERNA`, `IMPRESSORA_ZEBRA`, `NOME_IMPRESSORA_EXTERNA` | 0 registros |
| `principal.impressao_externa` | fila do ServiceImpressao (`OBJETO` inclui `ETIQUETA_PEDIDO`, `ETIQUETA_PRODUTO`, `ETIQUETA_TERMICA`; `CONTEUDO` JSON; `CONFIGURACAO_ETIQUETA_ID`) — sem índices além da PK | 0 |
| `producao.fila_impressao_etiqueta` | fila do **agente-impressao** do SAX Web (PPCP), `scripts_banco/script_fila_etiquetas.sql` | (script ainda não aplicado) |
| `producao.etiquetas_producoes` | controle de etiquetas impressas por produção (PPCP) | — |
| `principal.etiqueta_nf_plug4market`, `etiqueta_nf_vipp`, `etiqueta_nf_loggi`, `pedido_precode_etiqueta` | etiquetas prontas de marketplace/transportadoras (PDF/ZPL vindos de fora) — **fora do escopo** do configurador | — |

### 2.3 Qualidade dos dados de origem (engepad)

| Campo | Preenchido | Zerado (0) | Nulo | Órfão | Total |
|---|---|---|---|---|---|
| `cad_orca.CLIENTE` | 2.859 | 0 | 0 | 0 | 2.859 |
| `cad_orca.TRANSPORTADORA` | 43 | 2.816 | 0 | 0 | 2.859 |
| `cad_orca.QUANTIDADE` (volumes do pedido) > 0 | 43 | — | — | — | 2.859 |
| `pro_orca.PRODUTO` | 9.610 | 0 | 0 | 0 | 9.610 |
| `cad_nf.TRANSPORTADORA` | 932 | 29.481 | 0 | 0 | 30.413 |
| `cad_nf.QUANTIDADE` (volumes) > 0 | 8.265 | — | — | — | 30.413 (4 fracionados) |
| `cad_nf.PEDIDO` | 14.567 | 15.846 | 0 | **8.186** (não existe em `cad_orca`) | 30.413 |
| `cad_prod.VOLUMES` > 0 | 7 | 11.160 | ~1.282 (nulo) | — | 12.449 (0 fracionados) |

Conclusões: (a) **volumes da nota** estão preenchidos em só ~27% das notas — a tela precisa deixar o usuário informar a
quantidade de etiquetas quando a nota não tiver volumes (como o desktop faz com "cópias" mínimo 1); (b) `cad_nf.PEDIDO`
tem 8.186 códigos sem pedido correspondente (notas de entrada/migração) — a variável "nº do pedido" só imprime o número,
sem juntar dados do pedido; (c) volumes do cadastro do produto quase não são usados nesta base (7 produtos), então a
regra "volumes do produto" é opcional no modelo; (d) índices necessários já existem (`cad_nf.PEDIDO`, `FILIAL`, `DATA_EMISSAO`,
`CODIGO_CLI_FOR`; `pro_orca.ORCAMENTO`; `mvto_produtos.CHAVE_MVTO`). `cad_nf.TRANSPORTADORA` não tem índice (só
relevante se houver filtro por transportadora na tela de faturamento — ver decisão 16).

---

## 3. O que o SAX Web/API já têm

| Item | Onde | Aproveitamento |
|---|---|---|
| PDF de etiquetas da OP (A4 2×7 ou térmica 100×70 mm) com **dompdf** e Code128 desenhado em tabela HTML | `saxweb3.0/app/Controllers/Ppcp/ProductionOrders.php:279-350`, `app/Views/ppcp/production_orders/etiquetas_pdf.php` | prova que PDF no tamanho da etiqueta funciona; mas layout fixo, código de barras por `<td>` (largura em pt arredondada) e dompdf lento com centenas de páginas |
| Etiqueta de retalho 100×70 mm (`@page size`) | `app/Views/ppcp/etiqueta_retalho.php` | idem |
| **Impressão térmica direta pela API**: monta ZPL / ESC/POS / PPLA e envia por TCP 9100 à impressora de rede da célula | `api/services/ppcp/etiqueta_termica.js`, `controllers/ppcp/celula_impressora.js` | reaproveitar o envio TCP e os cuidados de escape (`^`, `~`) |
| **Fila + agente local** (`agente-impressao`): a API grava, o agente na rede do cliente busca, imprime e confirma (P→E→I/X, reentrega em 5 min) | `api/services/ppcp/fila_etiquetas.js`, `controllers/ppcp/fila_etiquetas.js`, rotas `/impressao/etiquetas/pendentes|confirmar`, `middlewares/verificar_token_api.js` | **caminho para a térmica da fase 2** (generalizar a fila, hoje com colunas do PPCP) |
| Imagens monocromáticas de produto para etiquetas | `api/services/vendas/etiqueta_produto/*`, tela `general/product_labels` | imagem/logo nos modelos |
| QR Code no navegador (`qrcode-generator@1.4.4` via CDN) | `Financial/Payment_links.php:75` | não serve para PDF de servidor |
| `pdfmake` (plugin) e leitor `quagga` | `public/plugins/` | pdfmake não tem posicionamento absoluto em mm confortável — não recomendado |
| `html-pdf` (PhantomJS, descontinuado) | `api/controllers/vendas/pedido.js:431` | **não usar** |
| Exportação padrão (dompdf/PhpSpreadsheet), `relatorio_pdf.php` | `app/Libraries/Exportacao.php` | só para o "Exportar" da listagem de modelos |
| Listagens de Pedidos (`Sales`) e Faturamentos (`Billings`) | `app/Controllers/Sales.php`, `Financial/Billings.php` | pontos de entrada ("Mais ações" → "Imprimir etiquetas") |

Não há nada de configurador/modelo de etiqueta no front nem na API.

---

## 4. Proposta para o SAX Web

### 4.1 Visão geral

```
Configurador (editor visual em mm)  ──grava JSON──▶  API /etiqueta_modelo  (publico.etiqueta_modelo)
                                                         │
Tela de geração (pedido / faturamento) ──▶ API /etiquetas/gerar
      seleção de itens, volumes,                  ├─ resolve variáveis (catálogo + permissões + filiais)
      cópias, posição inicial                     ├─ expande em N etiquetas (regra por volume/item/documento)
                                                   ├─ formato=pdf  → pdfkit + bwip-js → PDF (abre no navegador)
                                                   └─ formato=zpl  → compila layout → fila do agente / TCP 9100 (fase 2)
```

### 4.2 Configurador (recomendado: editor visual)

**Recomendação: editor de arrastar e soltar** sobre a área da etiqueta desenhada em escala (milímetros), com painel de
propriedades. Alternativa mais barata: formulário com uma lista de elementos (X, Y, largura, altura digitados) e
pré-visualização ao lado — resolve, mas o usuário final erra muito mais posição. O editor custa ~1 semana a mais e é o
que muda a experiência pedida ("o formato é antiquado").

Funções do editor:

- **Mídia** (primeiro passo): escolher um **gabarito pronto** ou "personalizado".
  - Folhas (catálogo na API, conferir medidas com a folha física antes de publicar):
    - Carta (216 × 279 mm): Pimaco **6180/6080** 25,4 × 66,7 mm (3 × 10 = 30); **6181/6081** 25,4 × 101,6 mm (2 × 10 = 20);
      **6182/6082** 33,9 × 101,6 mm (2 × 7 = 14); **6183** 50,8 × 101,6 mm (2 × 5 = 10); **6184** 84,7 × 101,6 mm (2 × 3 = 6);
      **6187** 12,7 × 44,45 mm (4 × 20 = 80).
    - A4 (210 × 297 mm): Pimaco **A4254** 25,4 × 63,5 mm (3 × 11 = 33), **A4256** 38,1 × 63,5 mm (3 × 7 = 21),
      **A4262** 33,9 × 99,0 mm (2 × 8 = 16), **A4263** 38,1 × 99,0 mm (2 × 7 = 14), **A4265** 93,1 × 99,0 mm (2 × 3 = 6),
      **A4248** 17 × 31 mm (96), **A4249** 15 × 26 mm (126), **A4251** 21,2 × 38,2 mm (65).
  - Rolos térmicos (uma etiqueta por página do PDF): **100 × 150** (padrão de transportadora/marketplace), 100 × 100,
    **100 × 50**, 100 × 70, 80 × 40, 60 × 40, 50 × 30, 40 × 25; rolo com 2 ou 3 colunas (ex.: 2 × 50 × 30 com 2 mm entre).
  - Personalizado: papel (largura × altura), etiqueta (largura × altura), colunas × linhas, margens superior/esquerda,
    espaço horizontal/vertical entre etiquetas, orientação, **ajuste fino X/Y** (calibração da impressora).
- **Elementos** posicionados em mm (x, y, largura, altura, rotação 0/90/180/270):
  - **Texto** com variáveis misturadas a texto fixo: `Pedido {pedido.numero} – {cliente.nome}`; fonte (2–3 famílias
    embutidas: sans, condensada, mono), tamanho em pt, negrito/itálico, alinhamento horizontal e vertical, **ajuste
    automático** (reduzir até caber / quebrar em até N linhas / cortar com "…"), maiúsculas opcional por elemento (o texto
    é gravado como veio do cadastro; a opção só muda a impressão).
  - **Código de barras**: Code128 (padrão), EAN-13 (com validação do dígito; se inválido, mostra aviso e não imprime
    barra errada), EAN-8, Code39, ITF-14, DataMatrix; mostrar texto abaixo sim/não; altura e "largura do módulo" em mm.
  - **QR Code** (nível de correção, tamanho em mm) — ex.: chave da NF-e, link de rastreio.
  - **Imagem**: logo da empresa (`GET /empresa/:id/logo`), imagem enviada ou imagem de produto (variável).
  - **Linha / retângulo / caixa** (bordas, preenchimento preto para faixas invertidas).
  - **Grupo de linhas do item** (fase 1.1, só se pedido): listar até N produtos numa etiqueta de volume.
- Régua em mm, grade com "imã" (0,5/1 mm), zoom, seleção múltipla, alinhar/distribuir, setas para mover 0,1/1 mm,
  desfazer/refazer, camadas (frente/trás), duplicar, travar.
- **Variáveis** num painel por grupo (Pedido, Cliente, Entrega, Item, Volume, Empresa, Transporte, Outros), com busca;
  clicar insere `{chave}` no texto selecionado ou cria um texto novo. Variáveis sem permissão aparecem com cadeado
  (regra "nunca ocultar").
- **Pré-visualização**: no editor, desenho em SVG/HTML com **dados de exemplo** do catálogo; botão
  **"Pré-visualizar PDF"** chama a API com um registro real escolhido (ou exemplo) e abre o PDF — garante que o que se vê
  é o que imprime.
- **Folha de calibração**: botão que gera um PDF com as bordas e cruzes de todas as etiquetas da folha para o usuário
  imprimir e ajustar X/Y.

Tecnologia do editor: JS de módulo ES como o resto do front (sem bundler). Duas opções: **Konva.js** (canvas, transformador
pronto para mover/redimensionar/girar) ou **SVG + interact.js**. Recomendo **SVG + interact.js** (unidades em mm direto
no `viewBox`, texto nítido, mais fácil de inspecionar) — decisão 5.

### 4.3 Geração do PDF — onde e com quê

| Opção | Precisão em mm | Código de barras | Centenas/milhares de etiquetas | Reuso (web, app, desktop) | Observação |
|---|---|---|---|---|---|
| **API Node: pdfkit + bwip-js** (recomendada) | exata (pontos PDF, 1 mm = 2,8346 pt) | vetorial (bwip-js gera os desenhos; Code128, EAN, QR, DataMatrix…) | rápido (streaming; ~1.000 etiquetas em poucos segundos) | mesmo endpoint serve SAX Web, aplicativo e, no futuro, o desktop | dados resolvidos onde já estão permissões/filiais; uma única implementação |
| Front PHP: dompdf (como a OP) | boa com `position:absolute` em mm, mas arredonda e quebra páginas de forma imprevisível | só como imagem ou tabela de `<td>` | lento (HTML→PDF por página, memória alta) | só web | dados teriam de vir da API de qualquer jeito |
| Navegador: jsPDF / pdf-lib | exata | precisa de bwip-js no navegador | depende da máquina (celular sofre) | só web | regra de volumes/cópias duplicada no JS; dados completos expostos ao navegador |
| Navegador: HTML + `@page` + `window.print()` | depende do navegador (margens/escala do diálogo) | SVG | pesado com muitas páginas | só web | é o mais frágil para etiqueta |

**Recomendação**: PDF na **API** com **pdfkit** (texto com quebra, fontes TTF embutidas com acento, imagens, vetores) e
**bwip-js** (puro JS, sem dependência nativa; desenha as barras como vetor). `pdf-lib` é melhor para editar PDFs
existentes; aqui criamos do zero, por isso pdfkit. O front só repassa (`/api/request` não serve para binário — usar um
método do controller que faz o `curl` e devolve `application/pdf` com `inline`, como `ProductionOrders::etiquetas`).

**Exibir e imprimir**: abrir o PDF em nova aba (ou `<iframe>` num modal com botões "Imprimir" e "Baixar"). Cuidados que
a tela e a wiki precisam explicar:

1. No diálogo de impressão, **"Tamanho real" / "Escala 100%"** (nunca "Ajustar à página") e margens "Nenhuma".
2. Papel do PDF = papel real: folha Carta para Pimaco 6xxx, A4 para A4xxx; **rolo: uma página por etiqueta do tamanho
   exato** (ex. 100 × 150 mm) e o mesmo tamanho configurado no driver da térmica.
3. Desvio sistemático de uma impressora → **ajuste fino X/Y** no modelo (decisão 9 sobre guardar por estação).
4. Celular: abre o PDF no visualizador do sistema; impressão via app do fabricante/AirPrint (sem garantia de escala).

### 4.4 Impressora térmica (fase 2)

| Caminho | Prós | Contras |
|---|---|---|
| **ZPL gerado pela API → fila `agente-impressao`** (recomendado) | já existe e está testado no PPCP; funciona com o usuário fora da rede; confirmação de impressão | precisa generalizar a fila (hoje `producao.fila_impressao_etiqueta` com colunas do PPCP) e instalar o agente no cliente |
| ZPL → TCP 9100 direto da API | já existe (`etiqueta_termica.js`) | só quando a API alcança a rede da impressora (servidor do cliente / VPN) |
| QZ Tray | imprime em qualquer impressora instalada | instalar Java/app; sem certificado pago aparece aviso a cada impressão |
| Zebra Browser Print | oficial Zebra | só Zebra; instalação por estação |
| WebUSB | sem instalação | só Chrome; no Windows exige trocar o driver (WinUSB) — inviável |
| PDF no driver Windows da térmica | já funciona na fase 1 | rasterização pelo driver; texto pequeno pode borrar; mais lento em lote |

Compilação do layout para ZPL: texto com fonte escalável `^A0` (ou fonte TTF baixada para a impressora), `^FB` para
quebra, `^BC` Code128, `^BE` EAN-13, `^BQ` QR, `^GB` linhas/caixas, `^GFA` imagens; posição em pontos conforme DPI do
modelo (203/300). Opção "imprimir como imagem" (rasteriza a página do PDF e manda `^GFA`) para fidelidade total quando
a fonte não bater. EPL/PPLA (Argox, Elgin antigas) entram depois, se houver cliente (P5).

**Fase 1 já atende térmica** pelo PDF (página do tamanho do rolo + driver Windows), o que cobre o pedido do usuário
("PDF na tela para verificar e mandar para a impressora").

### 4.5 Modelo de dados

**Recomendação: tabela nova** e **não** reaproveitar `tipos_etiq`:

- O formato é outro (layout JSON em mm × memo de caracteres); gravar JSON em `CONFIGURACAO` faria o desktop listar e
  tentar imprimir lixo (ele trata qualquer formato desconhecido como matricial — `uPedidoUtils.pas:1100-1142`).
- `tipos_etiq` é latin1 e `ROW_FORMAT=FIXED`; não tem datas, usuário, situação nem filial.
- Convivência: o desktop continua com os modelos dele; o web com os novos. Migração automática não é confiável (memo de
  comandos PPLA/ZPL e grade de caracteres) — oferecer **"Importar do desktop"** só para formatos Canvas/Matricial,
  convertendo cada linha do memo em elementos de texto com as variáveis mapeadas (tabela de correspondência
  `»A01` → `cliente.nome` etc. no catálogo). Térmica: refazer a partir de um gabarito.

Proposta (`${DB_PREFIX}_publico`, utf8mb4, script em `api/scripts_banco/script_etiquetas.sql`):

```sql
CREATE TABLE etiqueta_modelo (
  ID int NOT NULL AUTO_INCREMENT,
  NOME varchar(100) NOT NULL,
  ORIGEM enum('PEDIDO','FATURAMENTO','PRODUTO','CLIENTE','CAIXA','VOLUME', ...) NOT NULL,  -- mesmos nomes de tipos_etiq.TIPO quando houver
  UNIDADE enum('DOCUMENTO','VOLUME','ITEM','QUANTIDADE') NOT NULL,   -- regra de quantas etiquetas (4.6)
  GABARITO varchar(30) NULL,                    -- ex.: PIMACO_6180, ROLO_100x150; NULL = personalizado
  MIDIA json/mediumtext NOT NULL,               -- papel, etiqueta, colunas, linhas, margens, espaços, orientação, dpi
  LAYOUT mediumtext NOT NULL,                   -- JSON: { versao, elementos:[{tipo,x,y,l,a,rot,...}] }
  AJUSTE_X_MM decimal(5,2) NOT NULL DEFAULT 0, AJUSTE_Y_MM decimal(5,2) NOT NULL DEFAULT 0,
  FILIAL int NULL,                              -- NULL = todas as empresas; senão só a empresa (filial)
  PADRAO char(1) NOT NULL DEFAULT 'N',          -- padrão da origem (um por ORIGEM+FILIAL, validado na API)
  ATIVO char(1) NOT NULL DEFAULT 'S',
  TIPO_ETIQ_DESKTOP int NULL,                   -- de qual tipos_etiq foi importado (rastreio)
  USUARIO_CADASTRO int, DATA_CADASTRO datetime, USUARIO_ALTERACAO int, DATA_ALTERACAO datetime,
  PRIMARY KEY (ID), UNIQUE KEY uk_nome_origem (NOME, ORIGEM), KEY (ORIGEM, ATIVO), KEY (FILIAL)
);
```

(MySQL 5.6 não tem tipo `JSON` — usar `mediumtext` validado na API.) Opcional, decisão 11:
`${DB_PREFIX}_xlog.etiqueta_emissao` (ID, MODELO_ID, ORIGEM, REGISTRO_ID, FILIAL, QTD_ETIQUETAS, FORMATO pdf/zpl,
USUARIO, DATA, IP) — histórico de "quem imprimiu o quê", base para "reimprimir" e para a coluna "Etiqueta impressa" nas
listagens.

### 4.6 Catálogo de variáveis na API

Módulo `api/services/etiquetas/variaveis_<origem>.js`, no mesmo molde dos catálogos de filtro/colunas: cada variável com
`chave`, `rotulo`, `grupo`, `tipo` (texto, numero, moeda, quantidade, data, codigo), `exemplo`, `formato` (casas
decimais seguindo `DECIMAL_PROD_QTDE_VENDAS`/`DECIMAL_PROD_UNIT_VENDAS` da empresa), `permissao` (ex.: custos →
`009.11`, preço → permissão de ver preço do pedido), `desktop` (código antigo, para a importação) e a expressão de dados.

- `GET /etiquetas/catalogo/:origem` → grupos, variáveis (com `bloqueado` + mensagem quando sem permissão), exemplo.
- `POST /etiquetas/gerar` `{ modelo, origem, registros:[{ id, itens?:[{seq, copias, volumes}] }], posicao_inicial,
  copias, extras:{texto1..3}, formato:'pdf'|'zpl' }` → PDF (ou fila).
- Fase 1 — **Pedido**: tudo da seção 1.3 (sem duplicar por coluna), mais: endereço de entrega separado do principal,
  transportadora do pedido, observação de entrega, peso do item (`cad_prod`), unidade, quantidade do item, nº do
  volume/total, código de barras do item (GTIN/nº fabricante), status do pedido.
- Fase 1 — **Faturamento**: tudo da seção 1.3, mais: chave NF-e em QR/Code128-C, nº/série formatados separadamente,
  data de saída, nº do volume/total, peso por volume (peso bruto ÷ volumes), código de rastreio
  (`codigo_rastreamento`), textos extras 1–3 digitados na geração.
- **Visibilidade por filial**: toda consulta de pedido/nota usa `filiais.condicao(req, 'CO.FILIAL'/'N.FILIAL')`; registro
  de filial não liberada → 404. Os dados da empresa da etiqueta são os da filial do documento.
- Nunca montar SQL com texto da tela: o layout só referencia chaves do catálogo; chave desconhecida → 422 ao gravar.

### 4.7 Regras de quantidade e posição (tela de geração)

- **UNIDADE do modelo** decide a expansão: `DOCUMENTO` (1 por pedido/nota × cópias), `VOLUME` (n/total pelos volumes da
  nota ou do pedido; sem volumes → o usuário informa, mínimo 1), `ITEM` (1 por item × cópias por item, editável na
  grade como no desktop), `QUANTIDADE` (1 por unidade do item — ex.: 12 peças = 12 etiquetas; com limite).
- Opção "**volumes do produto**" no modelo ITEM (compatível com `cad_prod.VOLUMES`, regra de fração do desktop).
- **Posição inicial na folha**: o usuário clica na miniatura da folha para escolher onde começar (pula as já usadas).
- **Limite por geração**: ex. 2.000 etiquetas por PDF (acima, avisar/dividir); exportações grandes não se aplicam aqui
  porque o usuário quer ver o PDF na hora.
- Itens marcados por padrão: todos; filtro "só itens separados" (`QTDE_SEPARADA`) opcional.

### 4.8 Telas

| Tela | Rota (sugestão) | Padrão |
|---|---|---|
| **Modelos de etiqueta** (listagem) | `general/label_models` (Cadastros ou Parâmetros, decisão 13) | padrão Fornecedores: filtros na tela, seleção múltipla, Colunas, Filtro avançado, Exportar, Ajuda, prévia lateral com miniatura do modelo |
| **Editor do modelo** (criar/editar/visualizar) | `general/label_models/create|edit|view` | página única, barra de ações; editor ocupa a área central; histórico de alterações |
| **Etiquetas de pedidos** | `sales/order_labels` + "Mais ações → Imprimir etiquetas" na listagem de Pedidos (seleção múltipla) | escolha do modelo (padrão pré-selecionado), grade dos itens (marcar, cópias, volumes), posição inicial, botão "Gerar PDF" |
| **Etiquetas de faturamentos** | `financial/billing_labels` + "Mais ações" em Faturamentos | filtros iguais aos do `EtiqFatur` (empresa, emissão, série, transação, cidade, vendedor, transportadora, expedição), volumes por nota editáveis, textos extras, "Gerar PDF" |

Celular: listagem e geração funcionam a partir de 390 px; o **editor** é para tela grande (no celular, só visualizar e
gerar) — decisão 14.

### 4.9 Permissões

Os códigos **já existem no desktop**; recomendo reutilizá-los em vez de criar faixa 1000+:

| Ação | Código existente |
|---|---|
| Modelos: Consultar / Novo / Alterar / Excluir / Relatórios | **085** Config. de etiquetas (.01–.05) |
| Tela "Etiquetas de pedidos" | **322.01** Etiquetas – Pedidos |
| Imprimir etiqueta a partir do pedido (Mais ações) | **017.27** Vendas – Orçamentos › Etiquetas |
| Tela "Etiquetas de faturamentos" | **112.01** Etiquetas – Faturamentos |
| Imprimir a partir do faturamento (Mais ações) | **033.11** Faturamento – Consultas › Etiquetas |
| Variáveis de custo | **009.11** (custos de produtos) |

Assim não há alteração no `PERMISSOES.xml` nem na árvore do desktop na fase 1. Se for preciso uma função nova (ex.:
"Imprimir direto na térmica" ou "Alterar modelos de outra empresa"), ela entra como função nova do código existente
(ex. `085.06`) **também** no `PERMISSOES.xml`/TRV do desktop, conforme a regra do CLAUDE.md (próximo código livre da
faixa web seria 1029, só se surgir item realmente novo). Cadastrar os grupos em `permissoes_grupos()`; front nunca
oculta (Swal "Acesso negado"); API confere em `helper.verificarPermissao()` (gravar modelo com 085.02/.03/.04; gerar
com 322/112/017.27/033.11 conforme a origem); supervisor/acesso restrito liberados.

### 4.10 Auditoria, log e wiki

- `auditoria.registrar()` em incluir/alterar/excluir modelo (tabela `etiqueta_modelo`, rótulos da tela; o layout entra
  como resumo "elementos alterados: …" para não poluir o log); incluir em `UserLog::CADASTROS`.
- Exclusão de modelo usado em emissões: inativar (409 se houver `etiqueta_emissao`, caso a decisão 11 crie o histórico).
- Posts: **"SAX Web: modelos de etiquetas"** (configurador, gabaritos, calibração, impressão em 100%) e **"SAX Web:
  etiquetas de pedidos e faturamentos"** (ou dois posts); prints no ambiente **demo** — acrescentar ao
  `api/demo/gerar_dados.js` modelos de exemplo, pedidos com itens/volumes e notas com volumes e transportadora.

### 4.11 Parâmetros

Nenhum parâmetro novo obrigatório. Entram no catálogo (`parametros_catalogo.js`) com explicação, no assunto
"Etiquetas": casas decimais de quantidade/preço de vendas (já existentes, nível empresa) como usados pela etiqueta;
`ATIVAR_RECURSOS_WMS` (só desktop, tipo Armazém). Modelo padrão por origem fica no próprio modelo (`PADRAO`), não em
parâmetro (decisão 12).

---

## 5. Etapas e esforço (1 desenvolvedor, estimativa)

| Etapa | Conteúdo | Esforço |
|---|---|---|
| 0 | Aprovação das decisões; medir `tipos_etiq` nos clientes (só contagens por TIPO/FORMATO/MODELO); script do banco + README | 1–2 dias |
| 1a | API: tabela, CRUD com auditoria, gabaritos, catálogo de variáveis de pedido e faturamento (com filiais e permissões), expansão de quantidades, renderizador PDF (pdfkit + bwip-js, fontes embutidas), testes | 8–10 dias |
| 1b | Front: listagem padrão de modelos (filtros, colunas, filtro avançado, exportar, prévia) | 3–4 dias |
| 1c | Editor visual (SVG + interact.js): mídia/gabarito, elementos, propriedades, variáveis, desfazer, pré-visualização, calibração | 10–12 dias |
| 1d | Telas de geração (pedidos e faturamentos) + "Mais ações" nas listagens, posição inicial, modal com PDF | 5–7 dias |
| 1e | Demo, wiki (2 posts com prints), revisão em celular/tablet, ajustes | 3–4 dias |
| **Fase 1** | **Pedido e faturamento em PDF** | **~6–8 semanas** |
| 2 | Térmica direta: compilador layout → ZPL (e "como imagem"), fila genérica de etiquetas, agente, tela de impressoras/serviços | 2–3 semanas |
| 3 | Demais origens, uma por vez: Produtos (maior; preço, tabela, grade, lote/série), Caixas da separação, Clientes (mala direta), Recebimentos, Séries/Lotes, Veículos, OP (trocar o modelo fixo atual pelo configurador) | 1–2 semanas cada |
| 4 (opcional) | Desktop chamar a API para imprimir modelos do web (substituir aos poucos o memo) | a avaliar |

## 6. Riscos

1. **Escala no diálogo de impressão** (o maior risco de suporte): mitigado com página do tamanho exato, aviso na tela,
   folha de calibração, ajuste X/Y e post na wiki.
2. **Térmicas pelo driver Windows** com papel configurado errado → etiqueta cortada; documentar e oferecer a fase 2.
3. **Dados incompletos**: volumes da nota em ~27% das notas; EAN inválidos; endereço de entrega vazio — regras de
   fallback por variável (ex.: entrega → principal) e aviso na pré-visualização.
4. **Fidelidade editor × PDF**: medir texto com a mesma fonte no editor (fontes servidas pelo front) e sempre conferir
   no "Pré-visualizar PDF".
5. **Convivência com o desktop**: modelos separados; clientes que dependem de um layout térmico antigo precisam recriá-lo.
6. **Desempenho**: lotes de milhares de etiquetas — gerar em streaming e limitar por geração.
7. **Dependências novas na API** (pdfkit, bwip-js, fontes TTF): puras em JS, sem binário nativo; conferir licenças (MIT).

---

## 7. Decisões para o usuário

| # | Ponto | Recomendação |
|---|---|---|
| 1 | Configurador | Editor visual arrastar-e-soltar em mm (alternativa: formulário com grade) |
| 2 | Onde gerar o PDF | Na API Node com **pdfkit + bwip-js** (não dompdf, não no navegador) |
| 3 | Exibição | PDF em nova aba/modal com "Imprimir" e "Baixar"; aviso fixo de "Tamanho real/100%" |
| 4 | Impressão térmica direta (ZPL) | Fase 2, pela fila do **agente-impressao** generalizada (TCP 9100 como alternativa); fase 1 imprime térmica pelo PDF |
| 5 | Tecnologia do editor | SVG + interact.js (alternativa: Konva.js) |
| 6 | Modelo de dados | Tabela nova `publico.etiqueta_modelo` com layout JSON; `tipos_etiq` intocada |
| 7 | Modelos do desktop | Sem migração automática; "Importar do desktop" só Canvas/Matricial; térmicos refeitos |
| 8 | Gabaritos | Pimaco Carta (6180/6080, 6181/6081, 6182/6082, 6183, 6184, 6187) e A4 (A4254, A4256, A4262, A4263, A4265, A4248, A4249, A4251) + rolos 100×150, 100×100, 100×70, 100×50, 80×40, 60×40, 50×30, 40×25 + personalizado |
| 9 | Ajuste fino de impressão | X/Y no modelo; opcional sobrepor por navegador/estação (localStorage) |
| 10 | Regra de quantidade | Campo "Unidade" no modelo: documento, volume, item ou quantidade; cópias e volumes editáveis na geração |
| 11 | Histórico de emissões | Criar `xlog.etiqueta_emissao` (quem, quando, modelo, documento, quantidade) para reimpressão e coluna "Etiqueta impressa" |
| 12 | Modelo padrão | Flag `PADRAO` por origem (e por empresa), sem parâmetro novo |
| 13 | Menu dos modelos | Parâmetros > Configurações de etiquetas (como no desktop: menu Configurações) |
| 14 | Editor no celular | Só visualizar e gerar no celular; editar em tela ≥ 1024 px |
| 15 | Permissões | Reusar 085, 322, 112, 017.27, 033.11 e 009.11; nenhum código novo na fase 1 |
| 16 | Tela de faturamentos | Mesmos filtros do desktop (empresa, emissão, série, transação, cidade, vendedor, transportadora, expedição); sem DANFE simplificada/marketplace nesta fase |
| 17 | Visibilidade | Pedidos e notas só das filiais liberadas ao usuário; modelo com filial opcional (NULL = todas) |
| 18 | Variáveis de custo/preço | Só com a permissão correspondente (custo 009.11); sem permissão, cadeado no editor e campo vazio na geração com aviso |
| 19 | Acentos e caixa | Imprimir como está no cadastro (com acento); "maiúsculas" opcional por elemento |
| 20 | Posição inicial | Seleção da 1ª etiqueta livre na miniatura da folha |
| 21 | Ordem das fases | Fase 1: pedido + faturamento em PDF; fase 2: térmica ZPL; fase 3: produtos e demais |

## 8. Perguntas

- **P1.** Podemos medir nas bases dos clientes (só contagens, sem dados) quantas configurações existem por `TIPO`,
  `FORMATO` e `MODELO` em `tipos_etiq`? Isso define o peso da importação e de PPLA × ZPL na fase 2.
- **P2.** Quais clientes pediram/usam etiquetas de pedido e de faturamento hoje, e com que mídia (folha Pimaco ou rolo
  térmico; qual tamanho)? Algum exemplo físico de etiqueta para servir de primeiro gabarito?
- **P3.** A etiqueta de faturamento deve incluir, já na fase 1, a **DANFE simplificada em etiqueta** (NT 2020.004,
  hoje FastReport no desktop) como um modelo pronto? Ou fica separada?
- **P4.** As etiquetas de **caixas da separação** (tipo CAIXA, `caixa_separacao`) entram junto com pedido na fase 1?
- **P5.** Na fase 2, há impressoras Argox/Elgin só com **PPLA/EPL** (sem emulação ZPL) em clientes ativos?
- **P6.** O agente-impressao já está instalado em algum cliente? Pode ser generalizado para etiquetas de vendas
  (fila fora do banco `producao`)?
- **P7.** Os textos extras do faturamento (F0–F2, digitados na hora) continuam necessários?
- **P8.** Deve existir "imprimir automaticamente ao faturar" (ex.: ao emitir a NF-e, gerar as etiquetas de volume com o
  modelo padrão)? Recomendo deixar para depois da fase 2.
- **P9.** O aplicativo (Flutter) também deve gerar etiquetas (ex.: na separação/expedição)? O endpoint da API já
  atenderia; seria um post "SAX App" à parte.

## 9. Respostas do usuário (11/11/2026)

| Pergunta | Resposta | Efeito na proposta |
|---|---|---|
| P1 — medir `tipos_etiq` nos clientes | Não é necessário | Sem levantamento nos clientes; importação dos modelos antigos continua opcional (decisão 7) |
| P2 — mídia mais usada | Etiqueta dos Correios em rolo, **138,11 × 106,36 mm** | Primeiro gabarito da fase 1 e tamanho padrão dos modelos prontos (decisão 8) |
| P3 — DANFE simplificada em etiqueta | Sim, com **modelo pronto padrão** para inserir em todos os clientes | Entra na fase 1 como modelo do sistema (faturamento), distribuído por script/semente igual em todas as bases; o cliente pode copiar e ajustar |
| P4 — caixas da separação | Sim | Origem "Caixa da separação" (`caixa_separacao`) entra na fase 1, junto com pedido e faturamento |
| P5 — impressoras só PPLA/EPL | Neste momento não | Fase 2 só com ZPL |
| P6 — agente de impressão | Existe, mas o agente de etiquetas deve ser **independente** | Fase 2 com um agente próprio de etiquetas (fila própria, fora do banco `producao`), sem depender do agente do PPCP |
| P7 — textos extras do faturamento | Sim | Variáveis de texto digitado na hora da geração (F0–F2) na fase 1 |
| P8 — imprimir automaticamente ao faturar | Criar um parâmetro | Parâmetro por empresa (Parâmetros da empresa, assunto Faturamento/Etiquetas): imprimir ao faturar S/N + modelo; vale quando a impressão direta (fase 2) existir; até lá, abre o PDF ao faturar |
| P9 — aplicativo | Neste momento não | Fora do escopo |

Decisões da seção 7 ajustadas por essas respostas: 4 (ZPL na fase 2 por agente independente), 8 (gabarito Correios 138,11 × 106,36 mm primeiro), 21 (fase 1 = pedido, faturamento com DANFE simplificada e caixas da separação; fase 2 = ZPL + agente + impressão automática ao faturar). As 21 decisões (com 4, 8 e 21 ajustadas) foram **aprovadas pelo usuário em 11/11/2026**.
